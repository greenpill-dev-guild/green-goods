/**
 * Story Quality Checker
 *
 * Keeps the design-system Storybook surface deterministic and agent-readable without
 * turning coverage into a broad visual-audit pass. Scope is intentionally
 * narrow: admin stories, shared Canvas stories consumed by admin shell work,
 * token contract stories, and curated client PWA/public shell stories.
 *
 * Usage: bun run scripts/quality/check-story-quality.ts
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { Glob } from "bun";

// STORY_QUALITY_ROOT points the check at a fixture tree (check-story-quality.test.mjs).
const REPO_ROOT = process.env.STORY_QUALITY_ROOT ?? join(import.meta.dir, "..", "..");

// Storybook runs axe on every story with `a11y: { test: "error" }` (set in the
// preview). A story that opts out with "todo" or "off" must be listed in this
// baseline, which only shrinks: a new opt-out fails, so does an entry whose
// story no longer opts out, and so does an entry the base branch's copy lacks.
// CI names that base in STORY_A11Y_BASELINE_BASE_REF; locally it is origin/develop.
const A11Y_PREVIEW = "packages/shared/.storybook/preview.tsx";
const A11Y_BASELINE = "scripts/data/storybook-a11y-todo-baseline.json";
// Every extension Storybook loads stories from (packages/shared/.storybook/main.ts).
const A11Y_STORY_GLOBS = [
  "packages/admin/src/**/*.stories.{ts,tsx}",
  "packages/client/src/**/*.stories.{ts,tsx}",
  "packages/shared/src/**/*.stories.{ts,tsx}",
  "packages/shared/.storybook/**/*.stories.{ts,tsx}",
] as const;

const TARGET_GLOBS = [
  "packages/admin/src/**/*.stories.tsx",
  "packages/shared/src/components/Canvas/**/*.stories.tsx",
] as const;

const TARGET_FILES = [
  "packages/shared/src/components/Cards/WorkCard/WorkCard.stories.tsx",
  "packages/shared/src/components/Display/ImageWithFallback.stories.tsx",
  "packages/shared/src/components/Dialog/ConfirmDialog.stories.tsx",
  "packages/shared/src/components/Dialog/DialogShell.stories.tsx",
  "packages/shared/src/components/Dialog/ImagePreviewDialog.stories.tsx",
  "packages/shared/src/components/Dialog/PwaSheet.stories.tsx",
  "packages/shared/src/components/Tokens/Animations.stories.tsx",
  "packages/shared/src/components/Vault/AssetSelector.stories.tsx",
  "packages/client/src/components/Layout/AppBar.stories.tsx",
  "packages/client/src/components/Communication/Offline/OfflineIndicator.stories.tsx",
  "packages/client/src/components/Sheets/AppSheet.stories.tsx",
  "packages/client/src/components/Navigation/SiteHeader.stories.tsx",
  "packages/client/src/views/PwaProtectedSurfaces.stories.tsx",
  "packages/client/src/views/PublicBrowserSurfaces.stories.tsx",
] as const;

interface Finding {
  file: string;
  line: number;
  rule: string;
  message: string;
}

function lineForIndex(source: string, index: number): number {
  return source.slice(0, index).split("\n").length;
}

function hasNearbyAllowComment(source: string, index: number, token: string): boolean {
  const start = Math.max(0, index - 400);
  const nearby = source.slice(start, index);
  return new RegExp(`storybook-quality-allow\\s+${token}`, "i").test(nearby);
}

function hasVisualHarnessTag(source: string): boolean {
  return /tags\s*:\s*\[[^\]]*["']visual-harness["'][^\]]*\]/.test(source);
}

function isHarnessName(name: string): boolean {
  return name.endsWith("Harness");
}

function isMockName(name: string): boolean {
  return /^Mock[A-Z0-9_]/.test(name);
}

function extractObjectBlock(
  source: string,
  objectStart: number,
): { block: string; start: number; end: number } | null {
  let depth = 0;
  let quote: '"' | "'" | "`" | null = null;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = objectStart; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    const prev = source[i - 1];

    if (inLineComment) {
      if (char === "\n") inLineComment = false;
      continue;
    }

    if (inBlockComment) {
      if (char === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }

    if (quote) {
      if (char === quote && prev !== "\\") quote = null;
      continue;
    }

    if (char === "/" && next === "/") {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (char === "/" && next === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }

    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      continue;
    }

    if (char === "{") {
      depth += 1;
      continue;
    }

    if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return {
          block: source.slice(objectStart, i + 1),
          start: objectStart,
          end: i + 1,
        };
      }
    }
  }

  return null;
}

function extractMetaBlock(source: string): { block: string; start: number; end: number } | null {
  const metaIndex = source.search(/\bconst\s+meta\b/);
  if (metaIndex === -1) return null;

  const objectStart = source.indexOf("{", metaIndex);
  if (objectStart === -1) return null;

  return extractObjectBlock(source, objectStart);
}

function extractStoryBlocks(source: string): Array<{ name: string; block: string; start: number }> {
  const matches = [...source.matchAll(/export\s+const\s+([A-Z][A-Za-z0-9_]*)\b/g)];
  return matches.map((match, index) => {
    const start = match.index ?? 0;
    const nextStart = matches[index + 1]?.index ?? source.length;
    return {
      name: match[1],
      block: source.slice(start, nextStart),
      start,
    };
  });
}

function metaComponentName(metaBlock: string): string | null {
  return /component\s*:\s*([A-Za-z_$][A-Za-z0-9_$]*)/.exec(metaBlock)?.[1] ?? null;
}

function hasNotRealComponentText(source: string): boolean {
  return /not\s+the\s+real(?:\s+component|\s+[`"']?[A-Z][A-Za-z0-9_$]*)/i.test(source);
}

function addLiteralFindings(
  findings: Finding[],
  file: string,
  source: string,
  pattern: RegExp,
  rule: string,
  message: string,
): void {
  for (const match of source.matchAll(pattern)) {
    findings.push({
      file,
      line: lineForIndex(source, match.index ?? 0),
      rule,
      message,
    });
  }
}

function checkFile(file: string, source: string): Finding[] {
  const findings: Finding[] = [];
  const meta = extractMetaBlock(source);
  const metaSource = meta?.block ?? "";
  const metaIsVisualHarness = hasVisualHarnessTag(metaSource);
  const componentName = metaComponentName(metaSource);

  addLiteralFindings(
    findings,
    file,
    source,
    /picsum\.photos/g,
    "deterministic-media",
    "Use deterministic Storybook fixture media instead of picsum.photos.",
  );

  addLiteralFindings(
    findings,
    file,
    source,
    /ipfs:\/\/(?:(?:Qm[A-Za-z0-9]*Example)|(?:bafy[a-z0-9]*example)|(?:[^"'`\s]*placeholder[^"'`\s]*)|(?:[^"'`\s]*mock[^"'`\s]*)|(?:[^"'`\s]*test[^"'`\s]*))/gi,
    "placeholder-ipfs",
    "Use deterministic fixture data instead of placeholder IPFS URIs.",
  );

  addLiteralFindings(
    findings,
    file,
    source,
    /Date\s*\.\s*now\s*\(/g,
    "frozen-clock",
    "Use STORYBOOK_NOW_SECONDS, hoursAgo, daysAgo, or daysFromNow instead of Date.now().",
  );

  addLiteralFindings(
    findings,
    file,
    source,
    /new\s+Date\s*\(\s*\)/g,
    "frozen-clock",
    "Use the frozen Storybook fixture clock instead of zero-argument new Date().",
  );

  if (meta) {
    if (componentName && isMockName(componentName) && !metaIsVisualHarness) {
      findings.push({
        file,
        line: lineForIndex(source, meta.start + metaSource.indexOf(componentName)),
        rule: "mock-meta-component",
        message:
          "Default meta.component should point at the real component; tag visual harness files with visual-harness.",
      });
    }

    if (
      componentName &&
      isHarnessName(componentName) &&
      !metaIsVisualHarness &&
      !hasNearbyAllowComment(source, meta.start + metaSource.indexOf(componentName), "state-harness")
    ) {
      findings.push({
        file,
        line: lineForIndex(source, meta.start + metaSource.indexOf(componentName)),
        rule: "harness-meta-component",
        message:
          "Default meta.component should not point at a *Harness wrapper unless the file is tagged visual-harness or has a nearby storybook-quality-allow state-harness comment for a real provider/state wrapper.",
      });
    }

    if (hasNotRealComponentText(metaSource) && !metaIsVisualHarness) {
      findings.push({
        file,
        line: lineForIndex(source, meta.start),
        rule: "visual-harness-tag",
        message:
          'Stories whose docs say they are not the real component must be tagged "visual-harness".',
      });
    }
  }

  for (const story of extractStoryBlocks(source)) {
    const storyIsVisualHarness = hasVisualHarnessTag(story.block);

    if (hasNotRealComponentText(story.block) && !metaIsVisualHarness && !storyIsVisualHarness) {
      findings.push({
        file,
        line: lineForIndex(source, story.start),
        rule: "visual-harness-tag",
        message:
          'Stories whose docs say they are not the real component must be tagged "visual-harness".',
      });
    }

    for (const renderMatch of story.block.matchAll(/<([A-Z][A-Za-z0-9_$]*(?:Mock|Harness))[\s/>]/g)) {
      const index = story.start + (renderMatch.index ?? 0);
      const name = renderMatch[1];
      if (
        (isHarnessName(name) || isMockName(name)) &&
        !metaIsVisualHarness &&
        !storyIsVisualHarness &&
        !hasNearbyAllowComment(source, index, "state-harness")
      ) {
        findings.push({
          file,
          line: lineForIndex(source, index),
          rule: "harness-render",
          message:
            "Stories should render the real component by default; tag visual harness stories with visual-harness or add a nearby storybook-quality-allow state-harness comment for a real provider/state wrapper.",
        });
      }
    }

    if (!/DarkMode/.test(story.name)) continue;
    const index = story.start;
    if (hasNearbyAllowComment(source, index, "dark-mode")) continue;
    findings.push({
      file,
      line: lineForIndex(source, index),
      rule: "dark-mode-duplicate",
      message:
        "Use the Storybook theme toolbar instead of DarkMode story exports, or add a nearby storybook-quality-allow dark-mode comment explaining the distinct behavior.",
    });
  }

  for (const story of extractStoryBlocks(source)) {
    if (story.name !== "Gallery") continue;
    const index = story.start;
    if (hasNearbyAllowComment(source, index, "gallery")) continue;
    findings.push({
      file,
      line: lineForIndex(source, index),
      rule: "generic-gallery",
      message:
        "Prefer StateCatalog for state matrices. Axis catalogs like VariantGallery and SizeGallery are allowed.",
    });
  }

  return findings;
}

/**
 * The source with every comment blanked to spaces, keeping line breaks and offsets, so a setting
 * that is only documented or commented out is not read as live code. Strings are skipped, so a
 * URL's `//` stays.
 */
function maskComments(source: string): string {
  let out = "";
  let quote: '"' | "'" | "`" | null = null;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quote) {
      out += char;
      if (char === "\\") {
        out += source[i + 1] ?? "";
        i += 1;
      } else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      out += char;
      continue;
    }
    const end =
      char === "/" && source[i + 1] === "/"
        ? source.indexOf("\n", i)
        : char === "/" && source[i + 1] === "*"
          ? source.indexOf("*/", i + 2) + 2
          : -2;
    if (end === -2) {
      out += char;
      continue;
    }
    const stop = end <= i ? source.length : end;
    out += source.slice(i, stop).replace(/[^\n]/g, " ");
    i = stop - 1;
  }
  return out;
}

/**
 * The stories in one file that opt out of failing on axe violations, keyed
 * `<file>::<export>`, or `<file>::meta` for the file's default meta.
 */
function a11yExemptions(file: string, source: string): { keys: string[]; unresolved: Finding[] } {
  const meta = extractMetaBlock(source);
  const stories = extractStoryBlocks(source);
  const keys = new Set<string>();
  const unresolved: Finding[] = [];

  // Only live code counts: a commented-out `a11y: { test: "todo" }` neither opts out nor keeps
  // a baseline entry alive, and a comment inside a value (`test: "error" /* note, here */`) may
  // hold a comma or brace. Masking keeps offsets, so lines and owners still match the source.
  const live = maskComments(source);
  // Keys may be quoted: `"a11y": { "test": "todo" }` opts out just the same.
  for (const match of live.matchAll(/(?:\ba11y|(["'])a11y\1)\s*:\s*\{/g)) {
    const objectStart = (match.index ?? 0) + match[0].length - 1;
    const liveBlock = extractObjectBlock(live, objectStart)?.block ?? "";
    const index = match.index ?? 0;
    // Only an exact literal is readable. Anything else (a variable, a call, an interpolated
    // template, an expression continued on the next line) could be "todo" or "off", so it fails
    // rather than pass unlisted. The value runs to the next comma or brace, across lines.
    const settings = [...liveBlock.matchAll(/(?:\btest|(["'])test\1)\s*:\s*([^,}]*)/g)].map((m) =>
      m[2].trim(),
    );
    const readable = /^(["'`])(?:error|todo|off)\1(?:\s+as\s+const)?$/;
    if (settings.some((value) => !readable.test(value))) {
      unresolved.push({
        file,
        line: lineForIndex(source, index),
        rule: "a11y-test-unresolved",
        message: 'Write the a11y test setting as a string literal ("error", "todo" or "off") so this check can read it.',
      });
      continue;
    }
    // `disable` in parameters and `manual` in globals also stop the test run from failing on axe,
    // so either one set to anything but a literal false is an opt-out too.
    const skipsAxe =
      /(?:\btest|(["'])test\1)\s*:\s*(["'`])(?:todo|off)\2/.test(liveBlock) ||
      [...liveBlock.matchAll(/(?:\b(?:disable|manual)|(["'])(?:disable|manual)\1)\s*:\s*([^,}]*)/g)].some(
        (m) => !/^false(?:\s+as\s+const)?$/.test(m[2].trim()),
      );
    if (!skipsAxe) continue;

    if (meta && index >= meta.start && index < meta.end) {
      keys.add(`${file}::meta`);
      continue;
    }
    const owner = stories.filter((story) => story.start <= index).at(-1);
    keys.add(`${file}::${owner?.name ?? "meta"}`);
  }

  return { keys: [...keys], unresolved };
}

function a11yBaselineFindings(
  exemptions: readonly string[],
  baseline: readonly string[],
  previewSource: string,
): Finding[] {
  const findings: Finding[] = [];
  const listed = new Set(baseline);
  const found = new Set(exemptions);

  // Comments are removed first, so a commented-out default cannot stand in for the live one.
  const livePreview = previewSource
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
  if (!/(?:\ba11y|(["'])a11y\1)\s*:\s*\{\s*(?:test|(["'])test\2)\s*:\s*["']error["']\s*,?\s*\}/.test(livePreview)) {
    findings.push({
      file: A11Y_PREVIEW,
      line: 1,
      rule: "a11y-error-default",
      message: 'The Storybook preview must keep parameters.a11y = { test: "error" }.',
    });
  }

  for (const key of [...found].sort()) {
    if (listed.has(key)) continue;
    const [file] = key.split("::");
    findings.push({
      file,
      line: 1,
      rule: "a11y-todo-baseline",
      message: `${key} skips axe failures (a11y test "todo" or "off") but is not in ${A11Y_BASELINE}. Fix the violations instead; the baseline only shrinks.`,
    });
  }

  for (const key of [...listed].sort()) {
    if (found.has(key)) continue;
    findings.push({
      file: A11Y_BASELINE,
      line: 1,
      rule: "a11y-todo-baseline-stale",
      message: `${key} no longer skips axe failures; remove it from ${A11Y_BASELINE}.`,
    });
  }

  if (listed.size !== baseline.length) {
    findings.push({
      file: A11Y_BASELINE,
      line: 1,
      rule: "a11y-todo-baseline-duplicate",
      message: "The baseline lists a story more than once.",
    });
  }

  return findings;
}

async function scanGlobs(patterns: readonly string[]): Promise<string[]> {
  const files = new Set<string>();
  for (const pattern of patterns) {
    // `dot` lets wildcards cross hidden folders as well, so stories under
    // packages/shared/.storybook are read whichever way a Bun version treats the literal segment.
    for await (const match of new Glob(pattern).scan({ cwd: REPO_ROOT, dot: true })) {
      files.add(match);
    }
  }
  return [...files].sort((a, b) => a.localeCompare(b));
}

/** Entries the base branch's copy of the baseline lacks; none when the base has no copy. */
function a11yBaselineGrowth(current: readonly string[]): Finding[] {
  const git = (...args: string[]) =>
    spawnSync("git", args, { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const resolves = (ref: string) => git("rev-parse", "--verify", "--quiet", `${ref}^{commit}`).status === 0;
  const required = process.env.STORY_A11Y_BASELINE_BASE_REF;
  const base = required ? (resolves(required) ? required : undefined) : resolves("origin/develop") ? "origin/develop" : undefined;
  if (required && base !== required) {
    return [
      {
        file: A11Y_BASELINE,
        line: 1,
        rule: "a11y-todo-baseline-base",
        message: `The base ${required} is not available, so the baseline cannot be compared with it.`,
      },
    ];
  }
  if (!base) return [];
  const ref = git("merge-base", "HEAD", base).stdout.trim() || base;
  const shown = git("show", `${ref}:${A11Y_BASELINE}`);
  // Before the baseline existed on the base branch there is nothing to grow from.
  if (shown.status !== 0) return [];
  const previous = new Set((JSON.parse(shown.stdout) as { stories: string[] }).stories);
  return current
    .filter((key) => !previous.has(key))
    .map((key) => ({
      file: A11Y_BASELINE,
      line: 1,
      rule: "a11y-todo-baseline-growth",
      message: `${key} is not in ${base}'s copy of the baseline. Fix the story's violations instead of adding it; the baseline only shrinks.`,
    }));
}

function checkA11yBaseline(storyFiles: readonly string[]): Finding[] {
  const baseline = JSON.parse(readFileSync(join(REPO_ROOT, A11Y_BASELINE), "utf8")) as {
    stories: string[];
  };
  const scanned = storyFiles.map((file) =>
    a11yExemptions(file, readFileSync(join(REPO_ROOT, file), "utf8")),
  );
  const exemptions = scanned.flatMap((result) => result.keys);
  return [
    ...scanned.flatMap((result) => result.unresolved),
    ...a11yBaselineFindings(
      exemptions,
      baseline.stories,
      readFileSync(join(REPO_ROOT, A11Y_PREVIEW), "utf8"),
    ),
    ...a11yBaselineGrowth(baseline.stories),
  ];
}

async function collectStoryFiles(): Promise<string[]> {
  const files = new Set<string>();

  for (const pattern of TARGET_GLOBS) {
    const glob = new Glob(pattern);
    for await (const match of glob.scan({ cwd: REPO_ROOT })) {
      files.add(match);
    }
  }

  for (const file of TARGET_FILES) {
    if (existsSync(join(REPO_ROOT, file))) {
      files.add(file);
    }
  }

  return [...files].sort((a, b) => a.localeCompare(b));
}

async function main() {
  const files = await collectStoryFiles();
  const a11yFiles = await scanGlobs(A11Y_STORY_GLOBS);
  const findings = [
    ...files.flatMap((file) => checkFile(file, readFileSync(join(REPO_ROOT, file), "utf8"))),
    ...checkA11yBaseline(a11yFiles),
  ];

  console.log("\n--- Storybook Story Quality (design-system stories) ---\n");
  console.log(
    `Checked ${files.length} story file(s), and ${a11yFiles.length} for accessibility opt-outs.\n`,
  );

  if (findings.length > 0) {
    console.error("Story quality issues:");
    for (const finding of findings) {
      console.error(
        `  - ${finding.file}:${finding.line} [${finding.rule}] ${finding.message}`,
      );
    }
    console.error(`\nFAIL: ${findings.length} story quality issue(s) found.\n`);
    process.exit(1);
  }

  console.log("PASS: Story quality guardrails are satisfied.\n");
}

main();
