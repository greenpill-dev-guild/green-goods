import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs, { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CODE_NAME_SOURCES,
  codeNamesFrom,
  addedLineNumbersFromDiff,
  checkDecisionLogCitations,
  collectGitHubAnchors,
  filterPresentPaths,
  findBrokenRootCodePaths,
  findDeadFragments,
  findMissingInstructionSections,
  findStaleLockedDecisions,
  findUnknownCodeNames,
  findUntaggedFenceOpenings,
  loadMarkdownParser,
  parseNameStatus,
  repositoryAnchors,
  scanDeletedSurfaceReferences,
  scanPersistentRetiredReferences,
} from "./check-guidance-links.mjs";
import { fixtureGitEnvironment } from "../lib/dev-shared.js";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "check-guidance-links.mjs");

test("catches references to removed root sections after a compatibility-only Claude migration", () => {
  const instructions = { "AGENTS.md": "## Validation\n### Browser Evidence\n", "CLAUDE.md": "@AGENTS.md\n" };
  assert.deepEqual(findMissingInstructionSections(
    "Read `AGENTS.md § Browser Evidence` and AGENTS.md § Validation before running checks.\n" +
      "AGENTS.md § Browser Evidence; label the proof.\n**AGENTS.md § Validation** — required.",
    "guide.md", instructions), []);
  assert.deepEqual(findMissingInstructionSections(
    "Read `CLAUDE.md § Validation Intent Ladder`.", "guide.md", instructions), [
    "guide.md: missing instruction section -> CLAUDE.md § Validation Intent Ladder",
  ]);
});

test("finds an untagged opening fence but accepts a tagged fence", () => {
  assert.deepEqual(findUntaggedFenceOpenings("```\ndiagram\n```", "guide.md"), [
    "guide.md:1: fenced code block is missing a language tag",
  ]);
  assert.deepEqual(findUntaggedFenceOpenings("```text\ndiagram\n```", "guide.md"), []);
});

test("checks root-relative Markdown paths written as inline code", () => {
  const text = [
    "Read `docs/docs/reference/glossary.generated.mdx`.",
    "Do not read `docs/docs/missing.mdx`.",
  ].join("\n");
  assert.deepEqual(
    findBrokenRootCodePaths(text, ".claude/context/agent.md", (target) =>
      target.endsWith("glossary.generated.mdx")
    ),
    [".claude/context/agent.md: broken code path -> docs/docs/missing.mdx"]
  );
});

test("checks only changed fence openings", () => {
  const text = ["```", "legacy", "```", "```", "changed", "```"].join("\n");
  assert.deepEqual(findUntaggedFenceOpenings(text, "guide.md", new Set([4])), [
    "guide.md:4: fenced code block is missing a language tag",
  ]);
});

test("checks blockquoted fence openings", () => {
  const text = ["> ```", "> legacy", "> ```"].join("\n");
  assert.deepEqual(findUntaggedFenceOpenings(text, "guide.md", new Set([1])), [
    "guide.md:1: fenced code block is missing a language tag",
  ]);
});

test("grandfathers every fence in a pure rename", () => {
  const text = ["```", "legacy", "```"].join("\n");
  assert.deepEqual(findUntaggedFenceOpenings(text, "renamed.md", new Set()), []);
});

test("extracts added line numbers without counting Git markers", () => {
  const diff = [
    "+++ b/guide.md",
    "@@ -2,1 +2,2 @@",
    "+first",
    "\\ No newline at end of file",
    "+second",
  ].join("\n");
  assert.deepEqual([...addedLineNumbersFromDiff(diff).get("guide.md")], [2, 3]);
});

test("finds consumers of a deleted slash command", () => {
  const failures = scanDeletedSurfaceReferences(
    [{ path: "docs/guide.mdx", text: "Resume with `/status --resume`." }],
    [".claude/skills/status/SKILL.md"],
  );
  assert.equal(failures.length, 1);
  assert.match(failures[0], /deleted surface -> \/status/);
});

test("a retired skill's path matches its whole folder name, not a longer one", () => {
  const deleted = [".claude/skills/ship/SKILL.md"];
  const scan = (text) => scanDeletedSurfaceReferences([{ path: "docs/guide.md", text }], deleted);
  assert.deepEqual(scan("Read .claude/skills/ship-change/SKILL.md first."), []);
  for (const stale of ["See .claude/skills/ship/SKILL.md.", "See skills/ship.", "See `skills/ship`"]) {
    assert.equal(scan(stale).length, 1, stale);
  }
  // Claude Code's own /ship is still a command people type, so naming it is not a stale reference.
  assert.deepEqual(scan("Claude Code's built-in `/ship` is typed by a person."), []);
});

test("finds source consumers of a deleted slash command", () => {
  const failures = scanDeletedSurfaceReferences(
    [{ path: "scripts/agents/qa-sheet-append.ts", text: "// Resume with /qa-triage." }],
    [".claude/skills/qa-triage/SKILL.md"],
  );
  assert.equal(failures.length, 1);
  assert.match(failures[0], /deleted surface -> \/qa-triage/);
});

test("a deleted guide basename does not match a longer filename that merely starts with it", () => {
  const deleted = [".claude/skills/testing/references/playwright.md"];
  assert.deepEqual(
    scanDeletedSurfaceReferences(
      [
        {
          path: "scripts/quality/check-codex-docs.js",
          text: 'const playwrightDoc = read("docs/docs/builders/testing/playwright.mdx");',
        },
      ],
      deleted,
    ),
    [],
  );
  assert.deepEqual(
    scanDeletedSurfaceReferences(
      [{ path: "docs/guide.mdx", text: "Keep `playwright.md.bak` and `playwright.md-notes` out of it." }],
      deleted,
    ),
    [],
  );
  const failures = scanDeletedSurfaceReferences(
    [{ path: "docs/guide.mdx", text: "See `playwright.md` for the rig." }],
    deleted,
  );
  assert.equal(failures.length, 1);
  assert.match(failures[0], /deleted surface -> playwright\.md/);
});

test("does not confuse status.json paths with the retired status command", () => {
  const failures = scanDeletedSurfaceReferences(
    [{ path: ".claude/skills/plan/SKILL.md", text: "Update .plans/active/example/status.json." }],
    [".claude/skills/status/SKILL.md"],
  );
  assert.deepEqual(failures, []);
});

test("does not confuse relative links, imports or escaped URLs with retired commands", () => {
  assert.deepEqual(scanDeletedSurfaceReferences([
    { path: "docs/guide.mdx", text: "[Architecture](../architecture#data), [contracts](./contracts)." },
    { path: "scripts/build.mjs", text: 'resolve("../../contracts"); const subpath = "./testing";' },
    { path: "scripts/audit.mjs", text: String.raw`const endpoint = /https:\/\/indexer\.example/;` },
  ], [
    ".claude/skills/architecture/SKILL.md",
    ".claude/skills/contracts/SKILL.md",
    ".claude/skills/testing/SKILL.md",
    ".claude/skills/indexer/SKILL.md",
  ]), []);
});

test("does not confuse public Markdown routes with a deleted guide basename", () => {
  assert.deepEqual(scanDeletedSurfaceReferences([
    { path: "docs/scripts/twins.mjs", text: 'const home = "/index.md";' },
    { path: "docs/scripts/audit.mjs", text: 'path.join(resolved, "index.md");' },
    { path: "docs/guide.mdx", text: "[Home](/index.md)." },
  ], [".claude/skills/index.md"]), []);
});

test("finds deleted slash commands followed by prose punctuation", () => {
  const failures = scanDeletedSurfaceReferences(
    [{ path: "docs/guide.mdx", text: "Run /review: before merging." }],
    [".claude/skills/review/SKILL.md"],
  );
  assert.equal(failures.length, 1);
});

test("does not confuse retired Claude commands with agent product commands", () => {
  const failures = scanDeletedSurfaceReferences(
    [{ path: "packages/agent/README.md", text: "Send /status to the Telegram bot." }],
    [".claude/skills/status/SKILL.md"],
  );
  assert.deepEqual(failures, []);

  const retiredAgentPrompt = scanDeletedSurfaceReferences(
    [{ path: "packages/agent/src/prompt.ts", text: "// Ask the operator to run /review." }],
    [".claude/skills/review/SKILL.md"],
  );
  assert.equal(retiredAgentPrompt.length, 1);
});

test("filters tracked paths that no longer exist in the worktree", () => {
  assert.deepEqual(
    filterPresentPaths(["kept.md", "deleted.md", "kept.md"], (file) => file === "kept.md"),
    ["kept.md"],
  );
});

test("allows explicit retirement notices", () => {
  const failures = scanDeletedSurfaceReferences(
    [{ path: "docs/guide.mdx", text: "The `/status` command was retired." }],
    [".claude/skills/status/SKILL.md"],
  );
  assert.deepEqual(failures, []);
});

test("rejects negated retirement notices", () => {
  const failures = scanDeletedSurfaceReferences(
    [
      {
        path: "docs/guide.mdx",
        text: "The /review command has not been retired; keep using it.",
      },
    ],
    [".claude/skills/review/SKILL.md"],
  );
  assert.equal(failures.length, 1);
});

test("does not treat an unrelated move as a retirement notice", () => {
  const failures = scanDeletedSurfaceReferences(
    [{ path: "docs/guide.mdx", text: "Once the data has moved, run `/status`." }],
    [".claude/skills/status/SKILL.md"],
  );
  assert.equal(failures.length, 1);
});

test("finds source comments pointing at a deleted design guide", () => {
  const failures = scanDeletedSurfaceReferences(
    [{ path: "packages/hub/src/index.css", text: "/* Follow spatial.md for layers. */" }],
    [".claude/skills/design/spatial.md"],
  );
  assert.equal(failures.length, 1);
  assert.match(failures[0], /spatial\.md/);
});

test("finds consumers of a deleted context guide", () => {
  const failures = scanDeletedSurfaceReferences(
    [
      {
        path: "packages/shared/src/ontology/green-goods-ontology.json",
        text: '{"source":".claude/context/ontology.md"}',
      },
    ],
    [".claude/context/ontology.md"],
  );
  assert.equal(failures.length, 1);
  assert.match(failures[0], /ontology\.md/);
});

test("allows static regex retirement notices", () => {
  const failures = scanPersistentRetiredReferences(
    [{ path: "docs/guide.mdx", text: "The /principles command was retired." }],
  );
  assert.deepEqual(failures, []);
});

test("rejects negated static regex retirement notices", () => {
  const failures = scanPersistentRetiredReferences([
    {
      path: "docs/guide.mdx",
      text: "The /principles command was never removed; keep using it.",
    },
  ]);
  assert.equal(failures.length, 1);
});

test("does not confuse a colliding guide basename with an unrelated path", () => {
  const failures = scanDeletedSurfaceReferences(
    [{ path: "docs/guide.mdx", text: "See tests/ARCHITECTURE.md." }],
    [".claude/skills/design/ARCHITECTURE.md"],
    ["docs/guide.mdx", "tests/ARCHITECTURE.md"],
  );
  assert.deepEqual(failures, []);
});

test("finds a relative consumer when deleted guide basenames collide", () => {
  const failures = scanDeletedSurfaceReferences(
    [
      {
        path: ".claude/skills/design/SKILL.md",
        text: "Read [the architecture](./ARCHITECTURE.md).",
      },
    ],
    [".claude/skills/design/ARCHITECTURE.md"],
    [".claude/skills/design/SKILL.md", "tests/ARCHITECTURE.md"],
  );
  assert.equal(failures.length, 1);
});

test("parses deleted and renamed paths", () => {
  assert.deepEqual(
    parseNameStatus(
      "D\t.claude/skills/status/SKILL.md\nR100\t.claude/skills/design/spatial.md\t.claude/skills/design/surfaces.md\n",
    ),
    [
      { status: "D", path: ".claude/skills/status/SKILL.md" },
      {
        status: "R",
        oldPath: ".claude/skills/design/spatial.md",
        path: ".claude/skills/design/surfaces.md",
      },
    ],
  );
});

test("accepts DL citations present in the ledger and rejects unknown ones", () => {
  const ledger = "| DL-007 | 2026-08-16 | decision | rationale | codified | interaction-patterns.md |";
  const files = [
    {
      path: ".claude/skills/design/interaction-patterns.md",
      text: "steps follow DL-007\nrail split cites DL-099",
    },
  ];
  const failures = checkDecisionLogCitations(files, ledger);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /interaction-patterns\.md:2/);
  assert.match(failures[0], /DL-099/);
});

test("rejects duplicate ledger ids", () => {
  const ledger = [
    "| DL-007 | 2026-08-16 | a | b | codified | x |",
    "| DL-007 | 2026-08-28 | c | d | locked | — |",
  ].join("\n");
  const failures = checkDecisionLogCitations([], ledger);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /duplicate ledger id/);
  assert.match(failures[0], /DL-007/);
});

test("warns only on stale locked decision rows", () => {
  const ledger = [
    "| DL-009 | 2026-07-01 | old decision | why | locked | — |",
    "| DL-010 | 2026-07-01 | codified decision | why | codified | interaction-patterns.md |",
    "| DL-011 | 2026-08-27 | fresh decision | why | locked | — |",
  ].join("\n");
  const warnings = findStaleLockedDecisions(ledger, new Date("2026-08-28T00:00:00Z"), 30);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /DL-009 locked since 2026-07-01/);
});

test("rejects unknown CLI arguments", () => {
  const result = spawnSync(process.execPath, [script, "--unknown"], { encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unknown argument/);
});

test("guidance may name only code that tracked source contains, outside examples and retirements", () => {
  const known = new Set(["useQueueStats", "parseContractError", "DEFAULT_CHAIN_ID"]);
  const text = [
    "Use `useQueueStats()` and `parseContractError` with `DEFAULT_CHAIN_ID`.",
    "Prefer `useQueueStatistics` for counts and `USER_FRIENDLY_ERRORS` for copy.",
    "`AdminSettingRow` was retired for the shared row.",
    "Plain words like `Address`, `jobs` or `bun run test` are not code names.",
    "```ts",
    "const value = useExampleOnly();",
    "```",
    "Name a hook like `useXxxForm`.",
  ].join("\n");
  assert.deepEqual(findUnknownCodeNames(text, "guide.md", known), [
    "guide.md:2: no tracked source names `useQueueStatistics`",
    "guide.md:2: no tracked source names `USER_FRIENDLY_ERRORS`",
  ]);
  assert.deepEqual(findUnknownCodeNames("Call `newHelper()` here.", "guide.md", known, new Map([["newHelper", "reason"]])), []);
});

test("names inside member paths and calls count, and arguments do not", () => {
  const known = new Set(["jobQueueDB"]);
  assert.deepEqual(findUnknownCodeNames("Use `jobQueueDB.deletedMethod()` and `isStepValid(stepId)`.", "guide.md", known), [
    "guide.md:1: no tracked source names `deletedMethod`",
    "guide.md:1: no tracked source names `isStepValid`",
  ]);
});

test("a retirement notice covers the retired name, never the replacement it introduces", () => {
  const text = [
    "`oldHelper()` was replaced by `newMissingHelper()`.",
    "`oldName` was renamed to `newName`, and `goneName` was removed.",
    "`oldFirst` was removed along with `oldSecond`.",
    "`retiredHook` was retired; use `useLiveHook`.",
    "Migrating to 2.0 removed `formerHelper`.",
    // A preposition leads only after its own verb, a negated or nominal "use" leads nowhere, and
    // the name matches in its own case.
    "Renamed `oldLabel` to `newMissingLabel`.",
    "With 2.0, `openerRetired` was removed, and references to `referenceRetired` were deleted.",
    "Do not use `negatedRetired`; it was removed.",
    "Any use of `nominalRetired` was removed.",
    "`withRemoved` was removed with `alsoRemoved`.",
    "The `JobQueue` class was removed; use the `jobQueue` instance.",
    // A comma ends the clause, and every lead introduces a replacement: folded into, in favour of, prefer.
    "`oldThing` was renamed to `useLiveHook`, and references to `oldOther` were removed.",
    "`oldModule` was folded into `newMissingModule`.",
    "`oldApi` was removed in favour of `newMissingApi`.",
    "`oldUtil` was deleted; prefer `newMissingUtil`.",
    "`oldA1` was replaced along with `oldA2`.",
  ].join("\n");
  assert.deepEqual(findUnknownCodeNames(text, "guide.md", new Set(["useLiveHook", "jobQueue"])), [
    "guide.md:1: no tracked source names `newMissingHelper`",
    "guide.md:2: no tracked source names `newName`",
    "guide.md:6: no tracked source names `newMissingLabel`",
    "guide.md:13: no tracked source names `newMissingModule`",
    "guide.md:14: no tracked source names `newMissingApi`",
    "guide.md:15: no tracked source names `newMissingUtil`",
  ]);
  // A line may hold separators `.` does not match; the check reads it rather than failing.
  assert.deepEqual(findUnknownCodeNames("Call `liveMissing()`\u2028 then\r`afterCr()` and\u2029 more.", "guide.md", new Set(["liveMissing", "afterCr"])), []);
});

test("blockquoted fences are examples too, and a fence closes only on its own kind", () => {
  const text = [
    "> ```md",
    "> Call `quotedExample()` here.",
    "> ```",
    "Call `liveMissing()` here.",
    "~~~~md",
    "```",
    "Still inside: `innerExample()`.",
    "~~~~",
    "After: `afterMissing()`.",
    // A fence line at another quote depth, with an info string, or shorter is the example's text.
    "```md",
    "> ```ts",
    "> `quotedInsideExample()`",
    "> ```",
    "```",
    "Then `afterOuterMissing()`.",
    "````md",
    "````ts",
    "`infoInsideExample()`",
    "```",
    "````",
    // A quote's fence ends when its quote does.
    ">> ```ts",
    ">> `deepExample()`",
    "> Back out: `outerQuoteMissing()`.",
  ].join("\n");
  assert.deepEqual(findUnknownCodeNames(text, "guide.md", new Set()), [
    "guide.md:4: no tracked source names `liveMissing`",
    "guide.md:9: no tracked source names `afterMissing`",
    "guide.md:15: no tracked source names `afterOuterMissing`",
    "guide.md:23: no tracked source names `outerQuoteMissing`",
  ]);
});

test("the root, the docs site and app pages are sources; plans, settings and generated locks are not", () => {
  const root = mkdtempSync(path.join(tmpdir(), "gg-guidance-names-"));
  try {
    const env = fixtureGitEnvironment();
    const git = (...args) => execFileSync("git", args, { cwd: root, env, encoding: "utf8" });
    git("init", "-q");
    const sources = [
      "docs/docusaurus.config.ts",
      "docs/plugins/a.mjs",
      "docs/tina/config.ts",
      "ecosystem.config.cjs",
      "knip.ts",
      "package.json",
      "packages/a/src/b.ts",
      "packages/qa/index.html",
    ];
    const others = [".plans/a/status.json", ".plans/a/x.ts", ".claude/settings.json", "docs/docs/page.ts", "docs/tina/tina-lock.json"];
    for (const file of [...sources, ...others]) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), "{}\n");
    }
    git("add", "--", ...sources, ...others);
    assert.deepEqual(git("ls-files", "--", ...CODE_NAME_SOURCES).trim().split("\n").sort(), sources);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a file's own name vouches for it, and settings and this checker's fixtures never do", () => {
  const files = {
    "packages/hub/src/__tests__/AdminDialogStandard.guard.test.ts": "",
    "packages/a/src/b.ts": "const realName = 1;",
    ".claude/settings.json": "Use `staleHelper()`.",
    "scripts/quality/check-guidance-links.test.mjs": "fixtureOnlyName",
  };
  const names = codeNamesFrom(Object.keys(files), (file) => files[file]);
  assert.ok(names.has("AdminDialogStandard") && names.has("realName"));
  assert.ok(!names.has("staleHelper") && !names.has("fixtureOnlyName"));
});

test("a name only a comment mentions vouches for nothing, and a JSX tag names its component", async () => {
  const { parseSync } = await import("vite");
  const files = { "packages/a/src/errors.ts": "// The legacy USER_FRIENDLY_ERRORS lookup is gone.\nexport const parseError = () => {};\n" };
  const names = codeNamesFrom(Object.keys(files), (file) => files[file], parseSync);
  assert.ok(names.has("parseError") && !names.has("USER_FRIENDLY_ERRORS"));
  assert.deepEqual(findUnknownCodeNames("Wrap it in `<DashboardLayout />`.", "guide.md", new Set()), [
    "guide.md:1: no tracked source names `DashboardLayout`",
  ]);
});

test("comments vouch for nothing in Solidity, CSS, JSONC, YAML, shell or HTML either", () => {
  const files = {
    "packages/contracts/src/A.sol":
      '// legacySolName\n/** @notice natSpecName */\ncontract A { string s = "// keptInString"; bool enabled = true// solTailComment\n; function liveSolName() external {} }\n',
    "packages/a/styles.css": "/* cssCommentName */\n.liveClassName { background: url(//cdn/x.png); }\n",
    "tsconfig.json": '{ // jsoncCommentName\n  "compilerOptions": { "liveJsonName": true// jsonTailComment\n } }\n',
    ".github/workflows/a.yml": '# yamlCommentName\nrun: echo "#quotedHashName" liveYamlName # trailingYamlName\n',
    "scripts/a.sh": "#!/bin/sh\n# shellCommentName\necho ${#items[@]} liveShellName\n",
    "packages/a/index.html": '<!-- htmlCommentName -->\n<div id="liveHtmlName"></div>\n',
  };
  const names = codeNamesFrom(Object.keys(files), (file) => files[file]);
  const live = ["liveSolName", "keptInString", "liveClassName", "liveJsonName", "quotedHashName", "liveYamlName", "liveShellName", "liveHtmlName"];
  const gone = ["legacySolName", "natSpecName", "cssCommentName", "jsoncCommentName", "yamlCommentName", "trailingYamlName", "shellCommentName", "htmlCommentName", "solTailComment", "jsonTailComment"];
  assert.deepEqual(live.filter((name) => !names.has(name)), []);
  assert.deepEqual(gone.filter((name) => names.has(name)), []);
});

test("in active voice the name before the verb is the replacement, and a quoted fence ends with its quote", () => {
  const text = [
    "`newMissingHelper()` replaced `oldHelper()`.",
    "`goneHelper()` was replaced in 2.0.",
    "`retiredThing` replaced; see the changelog.",
    "> ```ts",
    "> const quoted = `insideQuote()`;",
    "Call `afterQuoteMissing()` here.",
    // Every name of a list before the verb is a replacement; a short passive leaves its subject retired.
    "`newListA` and `newListB` replaced `oldListA` and `oldListB`.",
    "`shortPassive` replaced with `newMissingSuccessor`.",
    "`adverbPassive`, now replaced entirely by `liveSuccessor`.",
  ].join("\n");
  assert.deepEqual(findUnknownCodeNames(text, "guide.md", new Set(["liveSuccessor"])), [
    "guide.md:1: no tracked source names `newMissingHelper`",
    "guide.md:6: no tracked source names `afterQuoteMissing`",
    "guide.md:7: no tracked source names `newListA`",
    "guide.md:7: no tracked source names `newListB`",
    "guide.md:8: no tracked source names `newMissingSuccessor`",
  ]);
});

test("each language's own rule decides where a hash comment starts, and an HTML page's scripts and styles lose theirs", async () => {
  const { parseSync } = await import("vite");
  const files = {
    "config.toml": "x = 1#tomlCommentName\nliveTomlKey = \"#notTomlComment\"\n",
    "packages/a/schema.graphql": "type LiveGqlType { field: Int }#gqlCommentName\n",
    "scripts/b.sh": "echo ok;#shellCommentName\necho ${#items[@]} liveShellWord\n",
    ".github/workflows/c.yml": "url: http://host/#liveAnchorName\n",
    "packages/a/page.html":
      "<script>const liveScriptName = `//notScriptComment`; // scriptCommentName\n/* blockScriptComment */ const re = /a\\/\\/b/;</script>\n<style>.liveStyleName { color: red } /* styleCommentName */</style>\n" +
      // A comment in a template's interpolation goes; a "<!--" or "/*" in a string or pattern is code.
      '<script>const t = `${liveValue // templateCommentName\n}`; const m = "<!--"; const p = s.replace(/\\/*$/, ""); const liveAfterMarker = 1;</script>\n' +
      // One pass in page order: the "<!--" string above does not open a comment that this one closes,
      // and an abrupt `<!-->` is a whole comment.
      "<!-- tail -->\n<!--><script>const liveAfterEmptyComment = 1;</script>\n<!-- end -->\n",
  };
  const names = codeNamesFrom(Object.keys(files), (file) => files[file], parseSync);
  const live = ["liveTomlKey", "notTomlComment", "LiveGqlType", "liveShellWord", "liveAnchorName", "liveScriptName", "notScriptComment", "liveStyleName", "liveValue", "liveAfterMarker", "liveAfterEmptyComment"];
  const gone = ["tomlCommentName", "gqlCommentName", "shellCommentName", "scriptCommentName", "blockScriptComment", "styleCommentName", "templateCommentName"];
  assert.deepEqual(live.filter((name) => !names.has(name)), []);
  assert.deepEqual(gone.filter((name) => names.has(name)), []);
});

test("an HTML end tag with anything before its bracket still ends the script", async () => {
  const { parseSync } = await import("vite");
  // A name that runs on past "script" (`</script-x>`) is not an end tag.
  const files = { "packages/a/page.html": "<script>const liveName = \"</script-x>\"; // goneScriptComment\n</script\t\n bar><!-- goneHtmlComment --!>\n<p>afterPageName</p>\n" };
  const names = codeNamesFrom(Object.keys(files), (file) => files[file], parseSync);
  assert.ok(names.has("liveName") && names.has("afterPageName"));
  assert.ok(!names.has("goneScriptComment") && !names.has("goneHtmlComment"));
});

// Each expected anchor below is the id GitHub gave the same heading when it rendered the file.
const anchorsIn = async (...lines) => [...collectGitHubAnchors((await loadMarkdownParser())(lines.join("\n\n")))];

test("a heading's anchor is the one GitHub gives it, through punctuation, markup and Unicode", async () => {
  assert.deepEqual(await anchorsIn(
    "# CI & GitHub Actions",
    "## Issue structure (Accepted Product Work / Accepted Research Task)",
    "## Never rename --color-primary",
    "## Schema Management — CRITICAL",
    "## `errors.payload-health` and *snake_case* [link text](https://example.com) ![alt](x.png)",
    "## A &amp; B ##",
    "## Привет non-latin 你好",
    "## Crème Brûlée",
    "## ΟΔΥΣΣΕΥΣ",
    "## 😄 - an emoji",
    "Setext heading\n---",
    "## Agent {#agent}",
  ), [
    "ci--github-actions",
    "issue-structure-accepted-product-work--accepted-research-task",
    "never-rename---color-primary",
    "schema-management--critical",
    "errorspayload-health-and-snake_case-link-text-",
    "a--b",
    "привет-non-latin-你好",
    "crème-brûlée",
    "οδυσσευσ",
    "---an-emoji",
    "setext-heading",
    "agent-agent",
  ]);
});

test("repeated headings are numbered past anchors already taken, wherever the heading sits", async () => {
  assert.deepEqual(await anchorsIn("## Echo", "## Echo", "## Echo 1", "## Echo-1", "## Echo"), [
    "echo", "echo-1", "echo-1-1", "echo-1-2", "echo-2",
  ]);
  assert.deepEqual(await anchorsIn("## Fred", "<h2 align=\"center\">Fred &amp;</h2>", "> ## Fred", "- ## Fred", "##"), [
    "fred", "fred-", "fred-1", "fred-2",
  ]);
});

test("custom anchors are the ids GitHub keeps, never Docusaurus ids, components, comments or examples", async () => {
  assert.deepEqual((await anchorsIn(
    "---\ntitle: Not a heading\n---",
    "## Corge <a id=\"Kept-Case\"></a>",
    "## Corge",
    "<a name='named'></a> <details id=folded><summary>More</summary></details>",
    "<h3 id=\"own\">Raw heading</h3>",
    "<TermAnchor id=\"component\" /> <a data-id=\"data\" title=\"id='quoted'\"></a>",
    "<!-- <a id=\"commented\"></a> -->",
    "`<a id=\"code\"></a>`",
    "```md\n## Example\n<a id=\"fenced\"></a>\n```",
  )).sort(), ["Kept-Case", "corge", "corge-", "folded", "named", "own", "raw-heading"]);
});

test("finds a dead fragment in every kind of link, and leaves live and unreadable ones alone", async () => {
  const parse = await loadMarkdownParser();
  const files = { "docs/a guide.md": "# Café\n\n## Live", "AGENTS.md": "# Root" };
  const anchorsOf = (file) => (file in files ? collectGitHubAnchors(parse(files[file])) : undefined);
  const check = (...lines) => findDeadFragments(parse(lines.join("\n")), "docs/page.md", (file) =>
    file === "docs/page.md" ? collectGitHubAnchors(parse(lines.join("\n"))) : anchorsOf(file));
  assert.deepEqual(check(
    "# Here",
    "[same page](#here) [spaces](<./a guide.md#live> \"Title\") [encoded](a%20guide.md#caf%C3%A9)",
    "[root](/AGENTS.md#root) [up](../AGENTS.md#root) [reference][live] <a href=\"../AGENTS.md#root\">html</a>",
    "[top](#top) [page](#) [url](https://example.com/x.md#gone) [source](../a.ts#L10) [lines](../AGENTS.md?plain=1#L3)",
    "`[code](#gone)`",
    "",
    "```md",
    "[example](#gone)",
    "```",
    "",
    "[live]: ../AGENTS.md#root",
  ), []);
  assert.deepEqual(check(
    "# Here",
    "[same page](#gone)",
    "[titled](<a guide.md#gone> \"Title\") and [wrong case](#Here)",
    "[malformed](../AGENTS.md#%E0%A4%A) [missing](<no file.md#here>)",
    "<a href=\"/AGENTS.md#gone\">html</a> [reference][dead]",
    "",
    "[dead]: ../AGENTS.md#here 'Title'",
  ), [
    "docs/page.md:2: dead fragment -> #gone",
    "docs/page.md:3: dead fragment -> a guide.md#gone",
    "docs/page.md:3: dead fragment -> #Here",
    "docs/page.md:4: dead fragment -> ../AGENTS.md#%E0%A4%A",
    "docs/page.md: broken link -> no file.md",
    "docs/page.md:5: dead fragment -> /AGENTS.md#gone",
    "docs/page.md:7: dead fragment -> ../AGENTS.md#here",
  ]);
});

test("a link's target is read only when it is a regular Markdown file inside the repository", async (t) => {
  const parse = await loadMarkdownParser();
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), "gg-guidance-boundary-")));
  try {
    const write = (file, text = "# Live\n") => {
      mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
      writeFileSync(path.join(base, file), text);
    };
    for (const file of ["repo/AGENTS.md", "repo/docs/page.md", "repo/docs/guide.mdx", "repo/..notes.md",
      "repo/docs/plain.txt", "repo/docs/folder.md/inner.md", "outside/fake.md", "repo-sibling/fake.md"]) write(file);
    for (const [link, target] of [
      ["repo/docs/alias.md", "../AGENTS.md"],
      ["repo/linked", "docs"],
      ["repo/docs/escape.md", "../../outside/fake.md"],
      ["repo/docs/absolute.md", path.join(base, "outside/fake.md")],
      ["repo/docs/sibling.md", "../../repo-sibling/fake.md"],
      ["repo/docs/chained.md", "escape.md"],
      ["repo/escape", "../outside"],
      ["repo/docs/renamed.md", "plain.txt"],
      ["repo/docs/dangling.md", "gone.md"],
      ["repo/docs/loop.md", "loop.md"],
      ["checkout", "repo"],
    ]) symlinkSync(target, path.join(base, link));

    const reads = [];
    for (const method of ["readFileSync", "openSync"]) {
      const original = fs[method];
      t.mock.method(fs, method, (file, ...rest) => {
        reads.push(path.relative(base, String(file)));
        return original(file, ...rest);
      });
    }
    const check = (root, target) => {
      reads.length = 0;
      const failures = findDeadFragments(parse(`[link](${target}#live)`), "docs/page.md", repositoryAnchors(path.join(base, root), parse));
      return { failures, reads: [...reads] };
    };

    // A checkout that is itself reached through a symlink is the same repository.
    for (const root of ["repo", "checkout"]) {
      for (const [target, read] of [
        ["", "repo/docs/page.md"],
        ["guide.mdx", "repo/docs/guide.mdx"],
        ["../AGENTS.md", "repo/AGENTS.md"],
        ["/AGENTS.md", "repo/AGENTS.md"],
        ["../..notes.md", "repo/..notes.md"],
        ["alias.md", "repo/AGENTS.md"],
        ["../linked/guide.mdx", "repo/docs/guide.mdx"],
      ]) assert.deepEqual(check(root, target), { failures: [], reads: [read] }, `${root}: ${target}`);
    }
    for (const target of [
      "../../outside/fake.md",
      "%2e%2e/%2e%2e/outside/fake.md",
      "..%2F..%2Foutside%2Ffake.md",
      "/../outside/fake.md",
      "../../repo-sibling/fake.md",
      "../../repo/AGENTS.md", // Back in only by the name this checkout's folder happens to have.
      "escape.md",
      "absolute.md",
      "sibling.md",
      "chained.md",
      "../escape/fake.md",
      "renamed.md",
      "folder.md",
      "dangling.md",
      "loop.md",
      "nul%00.md",
      "missing.md",
    ]) assert.deepEqual(check("repo", target), { failures: [`docs/page.md: broken link -> ${target}`], reads: [] }, target);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
