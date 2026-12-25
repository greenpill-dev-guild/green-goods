import assert from "node:assert/strict";
import test from "node:test";

import { cachedBlockReadsAfterCheatcode, cheatcodeHelpers } from "./check-cheatcode-block-reads.mjs";
import { stripSolidityNonCode } from "./check-solidity-test-names.mjs";

const contract = (body) => `contract T is Test {\n    function testT_case() public {\n${body}\n    }\n}\n`;
const reads = (body) => cachedBlockReadsAfterCheatcode(contract(body), "T.t.sol");

test("flags a cached chain id read after vm.chainId", () => {
  const findings = reads(
    ["        uint256 home = block.chainid;", "        vm.chainId(10);", "        vm.chainId(home);"].join("\n"),
  );
  assert.deepEqual(
    findings.map(({ line, name, value, assignedLine, movedLine }) => ({ line, name, value, assignedLine, movedLine })),
    [{ line: 5, name: "home", value: "chainid", assignedLine: 3, movedLine: 4 }],
  );
});

test("flags a cached timestamp read after a second warp, cast or not", () => {
  for (const assignment of ["uint256 start = block.timestamp;", "uint64 start = uint64(block.timestamp);"]) {
    const findings = reads(
      [`        ${assignment}`, "        vm.warp(start + 1 days);", "        vm.warp(start + 2 days);"].join("\n"),
    );
    assert.equal(findings.length, 1, assignment);
    assert.equal(findings[0].line, 5, assignment);
  }
});

test("flags a copy wrapped in parentheses, with or without a cast", () => {
  for (const assignment of [
    "uint256 home = (block.chainid);",
    "uint256 home = ((block.chainid));",
    "uint64 home = (uint64(block.chainid));",
  ]) {
    const findings = reads([`        ${assignment}`, "        vm.chainId(10);", "        vm.chainId(home);"].join("\n"));
    assert.equal(findings.length, 1, assignment);
    assert.equal(findings[0].line, 5, assignment);
  }
});

test("accepts a member and a sibling block's local that share the cached local's name", () => {
  assert.deepEqual(
    reads(
      [
        "        uint256 home = block.chainid;",
        "        assertEq(home, 31337);",
        "        vm.chainId(10);",
        "        assertEq(config.home, 7);",
      ].join("\n"),
    ),
    [],
  );
  assert.deepEqual(
    reads(
      [
        "        {",
        "            uint256 home = block.chainid;",
        "            assertEq(home, 31337);",
        "        }",
        "        vm.chainId(10);",
        "        {",
        "            uint256 home = 7;",
        "            assertEq(home, 7);",
        "        }",
      ].join("\n"),
    ),
    [],
  );
});

test("flags a read in a block nested inside the local's scope", () => {
  const findings = reads(
    [
      "        uint256 home = block.chainid;",
      "        vm.chainId(10);",
      "        if (true) {",
      "            vm.chainId(home);",
      "        }",
    ].join("\n"),
  );
  assert.equal(findings.length, 1);
  assert.equal(findings[0].line, 6);
});

test("flags reads after forge-std skip and rewind, and a block number after vm.roll", () => {
  assert.equal(reads(["        uint256 t = block.timestamp;", "        skip(1);", "        assertEq(t, 0);"].join("\n")).length, 1);
  assert.equal(reads(["        uint256 t = block.timestamp;", "        rewind(1);", "        assertEq(t, 0);"].join("\n")).length, 1);
  assert.equal(reads(["        uint256 n = block.number;", "        vm.roll(9);", "        assertEq(n, 0);"].join("\n")).length, 1);
});

test("accepts a read inside the first cheatcode, reads before it, and a cheatcode for another value", () => {
  assert.deepEqual(reads(["        uint256 start = block.timestamp;", "        vm.warp(start + 1 days);"].join("\n")), []);
  assert.deepEqual(
    reads(["        uint256 home = block.chainid;", "        assertEq(home, 31337);", "        vm.chainId(10);"].join("\n")),
    [],
  );
  assert.deepEqual(
    reads(["        uint256 start = block.timestamp;", "        vm.roll(9);", "        assertEq(start, 1);"].join("\n")),
    [],
  );
});

test("keeps each function's locals to that function", () => {
  const source = [
    "contract T is Test {",
    "    function testT_first() public {",
    "        uint256 home = block.chainid;",
    "        assertEq(home, 31337);",
    "    }",
    "    function testT_second() public {",
    "        vm.chainId(10);",
    "        uint256 home = 7;",
    "        assertEq(home, 7);",
    "    }",
    "}",
  ].join("\n");
  assert.deepEqual(cachedBlockReadsAfterCheatcode(source, "T.t.sol"), []);
});

test("ignores comments and strings", () => {
  assert.deepEqual(
    reads(
      [
        "        // uint256 home = block.chainid; vm.chainId(10); home;",
        '        string memory s = "uint256 home = block.chainid; vm.chainId(10); home";',
        "        /* uint256 t = block.timestamp; vm.warp(1); t; */",
      ].join("\n"),
    ),
    [],
  );
});

test("flags a read inside a loop that moves the value, even in the cheatcode's own arguments", () => {
  for (const loop of [
    ["        for (uint256 i = 1; i <= 3; i++) {", "            vm.warp(start + i * 1 days);", "        }"],
    ["        while (count < 3) {", "            count++;", "            vm.warp(start + count);", "        }"],
    ["        for (uint256 t = start; t < start + 3 days; t += 1 days) vm.warp(t);"],
  ]) {
    const findings = reads(["        uint256 start = block.timestamp;", "        uint256 count;", ...loop].join("\n"));
    assert.equal(findings.length, 1, loop.join(" "));
  }
});

test("flags a read after a fork switch", () => {
  for (const cheatcode of ["vm.selectFork(fork);", "vm.createSelectFork(rpc);", "vm.rollFork(9);"]) {
    const findings = reads(["        uint256 n = block.number;", `        ${cheatcode}`, "        assertEq(n, 1);"].join("\n"));
    assert.equal(findings.length, 1, cheatcode);
  }
});

test("treats a call to a helper that reaches a cheatcode, directly or through another helper, as moving the value", () => {
  const source = [
    "contract T is Test {",
    "    function _toOtherChain() internal {",
    "        vm.chainId(10);",
    "    }",
    "    function _viaHelper() internal {",
    "        _toOtherChain();",
    "    }",
    "    function testT_case() public {",
    "        uint256 home = block.chainid;",
    "        this._viaHelper();",
    "        vm.chainId(home);",
    "    }",
    "}",
  ].join("\n");
  const helpers = cheatcodeHelpers([stripSolidityNonCode(source)]);
  // The test function also calls vm.chainId, but nothing calls a test, so it is not a helper.
  assert.deepEqual(helpers.chainid.sort(), ["_toOtherChain", "_viaHelper"]);
  assert.deepEqual(cheatcodeHelpers([], { chainid: ["_shared"] }).chainid, ["_shared"]);
  assert.deepEqual(
    cachedBlockReadsAfterCheatcode(source, "T.t.sol", helpers).map(({ line }) => line),
    [11],
  );
  assert.deepEqual(cachedBlockReadsAfterCheatcode(source, "T.t.sol"), []);
});

test("ignores a member call named like a cheatcode and an assignment to the local", () => {
  assert.deepEqual(
    reads(["        uint256 t = block.timestamp;", "        timeline.rewind(3);", "        assertEq(t, 1);"].join("\n")),
    [],
  );
  assert.deepEqual(
    reads(["        uint256 t = block.timestamp;", "        vm.warp(9);", "        t = 4;"].join("\n")),
    [],
  );
});
