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
const moversByValue = {
  chainid: /\bvm\.chainId\s*\(/g,
  timestamp: /\b(?:vm\.warp|skip|rewind)\s*\(/g,
  number: /\bvm\.roll\s*\(/g,
};
// A plain copy, a cast, or either wrapped in parentheses: `x = block.chainid`, `x = uint64(block.timestamp)`,
// `x = (block.chainid)`. The source compiles, so the parentheses balance.
const cachedRead =
  /\b(?:uint\d*|int\d*)\s+(\w+)\s*=\s*(?:\(\s*)*(?:u?int\d*\s*\(\s*)?(?:\(\s*)*block\.(chainid|timestamp|number)(?:\s*\))*\s*;/g;

function lineAt(source, index) {
  return source.slice(0, index).split("\n").length;
}

/** Bodies of every function, modifier and constructor, as [start, end) offsets into `code`. */
function bodies(code) {
  const ranges = [];
  for (const match of code.matchAll(/\b(?:function|modifier|constructor)\b[^{;]*\{/g)) {
    const start = match.index + match[0].length;
    let depth = 1;
    let index = start;
    while (index < code.length && depth > 0) {
      if (code[index] === "{") depth++;
      else if (code[index] === "}") depth--;
      index++;
    }
    ranges.push([start, index - 1]);
  }
  return ranges;
}

function statementEnd(code, from, limit) {
  const end = code.indexOf(";", from);
  return end === -1 || end > limit ? limit : end + 1;
}

/** Offset of the `}` that closes the block a declaration at `from` sits in. */
function scopeEnd(code, from, limit) {
  let depth = 0;
  for (let index = from; index < limit; index++) {
    if (code[index] === "{") depth++;
    else if (code[index] === "}" && depth-- === 0) return index;
  }
  return limit;
}

/** Each read of a cached block value that follows a cheatcode moving that value. */
export function cachedBlockReadsAfterCheatcode(source, file) {
  const code = stripSolidityNonCode(source);
  const findings = [];
  for (const [bodyStart, bodyEnd] of bodies(code)) {
    for (const cached of code.slice(bodyStart, bodyEnd).matchAll(cachedRead)) {
      const [, name, value] = cached;
      const assignedEnd = bodyStart + cached.index + cached[0].length;
      // Only the local's own block can read it; a same-named local in a sibling block is another variable.
      const scope = code.slice(0, scopeEnd(code, assignedEnd, bodyEnd));
      const mover = new RegExp(moversByValue[value].source, "g");
      mover.lastIndex = assignedEnd;
      const moved = mover.exec(scope);
      if (!moved) continue;
      const movedEnd = statementEnd(code, moved.index, scope.length);
      // A member such as `config.home` is not the local.
      const read = new RegExp(`(?<![\\w.])${name}\\b`, "g");
      read.lastIndex = movedEnd;
      const later = read.exec(scope);
      if (!later) continue;
      findings.push({
        file,
        line: lineAt(source, later.index),
        name,
        value,
        assignedLine: lineAt(source, bodyStart + cached.index),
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
    const findings = solidityFiles(testRoot).flatMap((file) =>
      cachedBlockReadsAfterCheatcode(fs.readFileSync(file, "utf8"), path.relative(repoRoot, file)),
    );
    if (findings.length > 0) {
      console.error(
        `check-cheatcode-block-reads: ${findings.length} read(s) of a cached block value after the cheatcode that moves it:`,
      );
      for (const finding of findings) {
        console.error(
          `- ${finding.file}:${finding.line}: ${finding.name} copies block.${finding.value} (line ${finding.assignedLine}) and is read after the cheatcode on line ${finding.movedLine}`,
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
