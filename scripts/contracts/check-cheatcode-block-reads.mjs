#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isDirectRun } from "../lib/command-runner.mjs";
import { stripSolidityNonCode } from "./check-solidity-test-names.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(scriptPath), "../..");
const testRoot = path.join(repoRoot, "packages/contracts/test");

// Under via_ir with the optimizer (profile.ci, forge coverage --ir-minimum), solc may evaluate a
// local copied from block.chainid, block.timestamp or block.number where it is read, not where it is
// assigned. A read after the cheatcode that moves that value then sees the moved value. The optimizer-
// off profile.test that PR CI runs keeps the copy, so such a test passes on the PR and fails nightly.
const cheatcodes = {
  chainid: ["vm\\.chainId", "vm\\.selectFork", "vm\\.createSelectFork"],
  timestamp: ["vm\\.warp", "vm\\.selectFork", "vm\\.createSelectFork", "vm\\.rollFork", "skip", "rewind"],
  number: ["vm\\.roll", "vm\\.selectFork", "vm\\.createSelectFork", "vm\\.rollFork"],
};
const values = Object.keys(cheatcodes);
// A plain copy, a cast, or either wrapped in parentheses: `x = block.chainid`, `x = uint64(block.timestamp)`,
// `x = (block.chainid)`. The source compiles, so the parentheses balance. A derived value such as
// `block.timestamp + 1 hours` is left out: 14 such locals in the tree pass under profile.ci today.
const cachedRead =
  /\b(?:uint\d*|int\d*)\s+(\w+)\s*=\s*(?:\(\s*)*(?:u?int\d*\s*\(\s*)?(?:\(\s*)*block\.(chainid|timestamp|number)(?:\s*\))*\s*;/g;

/** Calls that move `value`: the cheatcodes and the helpers known to reach one. */
function moverPattern(value, helpers = []) {
  const names = [...cheatcodes[value], ...helpers];
  // Not a member call such as `list.skip(3)` (though `this._helper()` is the contract's own helper),
  // and not a helper's own declaration.
  return new RegExp(`(?:(?<=\\bthis\\.)|(?<![\\w.]))(?<!function\\s+)(?:${names.join("|")})\\s*\\(`, "g");
}

function lineAt(source, index) {
  return source.slice(0, index).split("\n").length;
}

/** Offset of the `}` that closes the block whose contents start at or before `from`. */
function blockEnd(code, from, limit) {
  let depth = 0;
  for (let index = from; index < limit; index++) {
    if (code[index] === "{") depth++;
    else if (code[index] === "}" && depth-- === 0) return index;
  }
  return limit;
}

function statementEnd(code, from, limit) {
  const end = code.indexOf(";", from);
  return end === -1 || end > limit ? limit : end + 1;
}

/** Every function, modifier and constructor body, with its name where it has one. */
function bodies(code) {
  return [...code.matchAll(/\b(?:function\s+(\w+)|modifier\s+(\w+)|constructor)\b[^{;]*\{/g)].map((match) => {
    const start = match.index + match[0].length;
    return { name: match[1] ?? match[2], start, end: blockEnd(code, start, code.length) };
  });
}

/** Each for, while and do loop that starts in [from, limit), from its keyword to the end of its body. */
function loops(code, from, limit) {
  const found = [];
  const keyword = /\b(?:for|while)\s*\(|\bdo\s*\{/g;
  keyword.lastIndex = from;
  for (let match = keyword.exec(code); match && match.index < limit; match = keyword.exec(code)) {
    let index = match.index + match[0].length;
    if (match[0].startsWith("do")) {
      found.push({ start: match.index, end: blockEnd(code, index, limit) });
      continue;
    }
    for (let depth = 1; index < limit && depth > 0; index++) {
      if (code[index] === "(") depth++;
      else if (code[index] === ")") depth--;
    }
    while (index < limit && /\s/.test(code[index])) index++;
    const end = code[index] === "{" ? blockEnd(code, index + 1, limit) : statementEnd(code, index, limit);
    found.push({ start: match.index, end });
  }
  return found;
}

/**
 * Names of the functions in `codes` that reach a cheatcode moving each value, directly or through
 * another such function, starting from the names in `known`. `codes` are sources with comments and
 * strings already stripped. Callers pass one test file plus what the shared fixtures in the test
 * tree's helpers folders yield, not the whole tree: names repeat across files, and matching every same-named function
 * would mark hundreds of unrelated calls. Test functions and setUp are never called, so they are
 * not helpers.
 */
export function cheatcodeHelpers(codes, known = {}) {
  const functions = codes.flatMap((code) =>
    bodies(code)
      .filter((body) => body.name && !/^(?:test|invariant)|^setUp$/.test(body.name))
      .map((body) => ({ name: body.name, text: code.slice(body.start, body.end) })),
  );
  const helpers = Object.fromEntries(values.map((value) => [value, new Set(known[value] ?? [])]));
  for (const value of values) {
    for (let grew = true; grew; ) {
      grew = false;
      const pattern = moverPattern(value, [...helpers[value]]);
      for (const { name, text } of functions) {
        pattern.lastIndex = 0;
        if (!helpers[value].has(name) && pattern.test(text)) {
          helpers[value].add(name);
          grew = true;
        }
      }
    }
  }
  return Object.fromEntries(values.map((value) => [value, [...helpers[value]]]));
}

/** Each read of a cached block value that follows a call moving that value. */
export function cachedBlockReadsAfterCheatcode(source, file, helpers = {}) {
  const code = stripSolidityNonCode(source);
  const findings = [];
  for (const body of bodies(code)) {
    for (const cached of code.slice(body.start, body.end).matchAll(cachedRead)) {
      const [, name, value] = cached;
      const assignedEnd = body.start + cached.index + cached[0].length;
      // Only the local's own block can read it; a same-named local in a sibling block is another variable.
      const scopeEnd = blockEnd(code, assignedEnd, body.end);
      const scope = code.slice(0, scopeEnd);
      const mover = moverPattern(value, helpers[value]);
      mover.lastIndex = assignedEnd;
      const moved = mover.exec(scope);
      if (!moved) continue;
      // In a loop, every read in it runs after the previous pass's cheatcode, even one written before
      // the cheatcode or inside its arguments. The first loop that holds the call is the outermost.
      const loop = loops(code, assignedEnd, scopeEnd).find(({ start, end }) => start <= moved.index && moved.index < end);
      // A member such as `config.home` is not the local, and assigning to it is not a read.
      const read = new RegExp(`(?<![\\w.])${name}\\b(?!\\s*=(?!=))`, "g");
      read.lastIndex = loop ? loop.start : statementEnd(code, moved.index, scopeEnd);
      const later = read.exec(scope);
      if (!later) continue;
      findings.push({
        file,
        line: lineAt(source, later.index),
        name,
        value,
        assignedLine: lineAt(source, body.start + cached.index),
        movedLine: lineAt(source, moved.index),
      });
    }
  }
  return findings;
}

function solidityFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return solidityFiles(full);
    return entry.name.endsWith(".sol") ? [full] : [];
  });
}

function main() {
  try {
    const files = solidityFiles(testRoot).map((file) => {
      const source = fs.readFileSync(file, "utf8");
      return { file, source, code: stripSolidityNonCode(source) };
    });
    const inHelpers = (file) => path.relative(testRoot, file).split(path.sep).includes("helpers");
    const shared = cheatcodeHelpers(files.filter(({ file }) => inHelpers(file)).map(({ code }) => code));
    const findings = files.flatMap(({ file, source, code }) =>
      cachedBlockReadsAfterCheatcode(source, path.relative(repoRoot, file), cheatcodeHelpers([code], shared)),
    );
    if (findings.length > 0) {
      console.error(
        `check-cheatcode-block-reads: ${findings.length} read(s) of a cached block value after a call that moves it:`,
      );
      for (const finding of findings) {
        console.error(
          `- ${finding.file}:${finding.line}: ${finding.name} copies block.${finding.value} (line ${finding.assignedLine}) and is read after the cheatcode or helper call on line ${finding.movedLine}`,
        );
      }
      console.error(
        "Under via_ir with the optimizer the copy can be re-read after the cheatcode. Keep the value in a storage field, or use a literal.",
      );
      process.exit(1);
    }
    console.log("check-cheatcode-block-reads: no Solidity test reads a cached block value after moving it.");
  } catch (error) {
    console.error(`check-cheatcode-block-reads: ${error.message}`);
    process.exit(2);
  }
}

if (isDirectRun(import.meta.url)) main();
