/**
 * Story Quality Checker
 *
 * Keeps the design-system Storybook surface deterministic and agent-readable without
 * turning coverage into a broad visual-audit pass. Scope is intentionally
 * narrow: hub stories, shared Canvas stories consumed by hub shell work,
 * token contract stories, and curated app PWA/public shell stories.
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
// Narrower than an opt-out, a story may turn off one axe rule that misfires on a story rendered
// alone, or leave a third party's markup out of the scan. Each such setting is a literal in
// `config.rules` or `context.exclude`, carries a written reason beside it, and is listed in this
// ledger, which only shrinks like the baseline. `region` is off for every story, in the preview
// alone, and no story turns it back on.
const A11Y_SCOPES = "scripts/data/storybook-a11y-scoped-rules.json";
const A11Y_STORY_SCOPABLE_RULES = new Set(["heading-order", "landmark-unique"]);
const A11Y_PREVIEW_SCOPABLE_RULES = new Set(["region"]);
// Every extension Storybook loads stories from (packages/shared/.storybook/main.ts).
const A11Y_STORY_GLOBS = [
  "packages/hub/src/**/*.stories.{ts,tsx}",
  "packages/app/src/**/*.stories.{ts,tsx}",
  "packages/shared/src/**/*.stories.{ts,tsx}",
  "packages/shared/.storybook/**/*.stories.{ts,tsx}",
] as const;

const TARGET_GLOBS = [
  "packages/hub/src/**/*.stories.tsx",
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
  "packages/app/src/components/Layout/AppBar.stories.tsx",
  "packages/app/src/components/Communication/Offline/OfflineIndicator.stories.tsx",
  "packages/app/src/components/Sheets/AppSheet.stories.tsx",
  "packages/app/src/components/Navigation/SiteHeader.stories.tsx",
  "packages/app/src/views/PwaProtectedSurfaces.stories.tsx",
  "packages/app/src/views/PublicBrowserSurfaces.stories.tsx",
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

/** The `[...]` array that starts at `arrayStart` in `source`, brackets matched, strings skipped. */
function extractArrayBlock(source: string, arrayStart: number): string | null {
  let depth = 0;
  let quote: string | null = null;
  for (let i = arrayStart; i < source.length; i += 1) {
    const char = source[i];
    if (quote) {
      if (char === "\\") i += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "[") depth += 1;
    else if (char === "]") {
      depth -= 1;
      if (depth === 0) return source.slice(arrayStart, i + 1);
    }
  }
  return null;
}

/** True when a comment of three words or more sits on `line` or the three lines above it. */
function hasReasonNear(source: string, line: number): boolean {
  const lines = source.split("\n").slice(Math.max(0, line - 4), line);
  return lines.some((text) => /(?:\/\/|\/\*)\s*[^\s*/]+\s+\S+\s+\S+/.test(text));
}

/**
 * The scoped rules in one file, keyed `<file>::<owner> rule:<id>` or `<file>::<owner>
 * exclude:<selector>`, where the owner is a story export, `meta`, or `preview` for the preview.
 * Anything this check cannot read as a literal, a rule outside the scopable set, a scope with no
 * reason beside it, and `region` turned back on are findings.
 */
function a11yScopes(file: string, source: string, isPreview = false): { keys: string[]; findings: Finding[] } {
  const meta = isPreview ? null : extractMetaBlock(source);
  const stories = isPreview ? [] : extractStoryBlocks(source);
  const live = maskComments(source);
  const keys: string[] = [];
  const findings: Finding[] = [];
  const unreadable = (index: number, what: string) =>
    findings.push({
      file,
      line: lineForIndex(source, index),
      rule: "a11y-scope-unresolved",
      message: `Write ${what} as literals so this check can count them: config.rules as { id: "<rule>", enabled: false } entries, context as { exclude: ["<selector>"] }, and no options.`,
    });

  for (const match of live.matchAll(/(?:\ba11y|(["'])a11y\1)\s*:\s*/g)) {
    const objectStart = (match.index ?? 0) + match[0].length;
    // A variable, call or spread could carry any setting, so only a literal object is read.
    if (live[objectStart] !== "{") {
      unreadable(objectStart, "the a11y settings");
      continue;
    }
    const block = extractObjectBlock(live, objectStart)?.block ?? "";
    if (block.includes("...")) unreadable(objectStart, "the a11y settings");
    const owner = isPreview
      ? "preview"
      : meta && objectStart >= meta.start && objectStart < meta.end
        ? "meta"
        : (stories.filter((story) => story.start <= objectStart).at(-1)?.name ?? "meta");
    const scope = (suffix: string, at: number) => {
      if (!hasReasonNear(source, lineForIndex(source, at))) {
        findings.push({
          file,
          line: lineForIndex(source, at),
          rule: "a11y-scope-reason",
          message: `Say why beside ${suffix}: a comment on its line or just above it.`,
        });
      }
      keys.push(`${file}::${owner} ${suffix}`);
    };

    // axe.run options can turn rules off or narrow the run to a few; this check reads neither.
    const options = /(?:\b(?:options|runOnly)|(["'])(?:options|runOnly)\1)\s*:/.exec(block);
    if (options) unreadable(objectStart + options.index, "the a11y settings");

    const config = /(?:\bconfig|(["'])config\1)\s*:\s*/.exec(block);
    if (config && block[config.index + config[0].length] !== "{") {
      unreadable(objectStart + config.index + config[0].length, "config");
    } else if (config) {
      const configStart = objectStart + config.index + config[0].length;
      const configBlock = extractObjectBlock(live, configStart)?.block ?? "";
      const rules = /(?:\brules|(["'])rules\1)\s*:\s*\[/.exec(configBlock);
      const rulesStart = rules ? configStart + rules.index + rules[0].length - 1 : -1;
      const rulesBlock = rules ? (extractArrayBlock(live, rulesStart) ?? "") : "";
      const rest = rules ? configBlock.replace(rules[0].slice(0, -1) + rulesBlock, "") : configBlock;
      if (!/^\{[\s,]*\}$/.test(rest)) unreadable(configStart, "config");
      const entry = /\{\s*(?:id|(["'])id\1)\s*:\s*(["'])([\w-]+)\2\s*,\s*(?:enabled|(["'])enabled\4)\s*:\s*(true|false)\s*,?\s*\}/g;
      if (rulesBlock.replace(entry, "").replace(/[\s,]/g, "") !== "[]") {
        unreadable(rulesStart, "config.rules");
      }
      for (const rule of rulesBlock.matchAll(entry)) {
        const [, , , id, , enabled] = rule;
        const at = rulesStart + (rule.index ?? 0);
        if (id === "region" && enabled === "true") {
          findings.push({
            file,
            line: lineForIndex(source, at),
            rule: "a11y-region-enabled",
            message: "region stays off for every story: a story is a fragment with no page landmarks.",
          });
          continue;
        }
        if (enabled !== "false") continue;
        const scopable = isPreview ? A11Y_PREVIEW_SCOPABLE_RULES : A11Y_STORY_SCOPABLE_RULES;
        if (!scopable.has(id)) {
          findings.push({
            file,
            line: lineForIndex(source, at),
            rule: "a11y-scope-rule",
            message: `${id} may not be turned off ${isPreview ? "in the preview" : "on a story"}. Fix the violation, or hold the story with a11y test "todo" in the baseline.`,
          });
          continue;
        }
        scope(`rule:${id}`, at);
      }
    }

    const context = /(?:\bcontext|(["'])context\1)\s*:\s*/.exec(block);
    if (context) {
      const contextStart = objectStart + context.index + context[0].length;
      const contextBlock = live[contextStart] === "{" ? (extractObjectBlock(live, contextStart)?.block ?? "") : "";
      const exclude = /^\{\s*(?:exclude|(["'])exclude\1)\s*:\s*\[/.exec(contextBlock);
      const excludeStart = exclude ? contextStart + exclude[0].length - 1 : -1;
      const excludeBlock = exclude ? (extractArrayBlock(live, excludeStart) ?? "") : "";
      const selector = /(["'])([^"'`\n]+)\1/g;
      const tail = exclude ? contextBlock.slice(exclude[0].length - 1 + excludeBlock.length) : "";
      if (
        isPreview ||
        !exclude ||
        !/^[\s,]*\}$/.test(tail) ||
        excludeBlock.replace(selector, "").replace(/[\s,]/g, "") !== "[]"
      ) {
        unreadable(contextStart, "context");
      } else {
        for (const match of excludeBlock.matchAll(selector)) {
          scope(`exclude:${match[2]}`, excludeStart + (match.index ?? 0));
        }
      }
    }
  }

  return { keys, findings };
}

/** Ledger entries without a scope, scopes without an entry, and duplicate entries. */
function a11yScopeLedgerFindings(scopes: readonly string[], ledger: readonly string[]): Finding[] {
  const listed = new Set(ledger);
  const found = new Set(scopes);
  const findings: Finding[] = [];
  for (const key of [...found].sort()) {
    if (listed.has(key)) continue;
    findings.push({
      file: key.split("::")[0],
      line: 1,
      rule: "a11y-scope-unlisted",
      message: `${key} narrows axe but is not in ${A11Y_SCOPES}. Fix the violation instead; the ledger only shrinks.`,
    });
  }
  for (const key of [...listed].sort()) {
    if (found.has(key)) continue;
    findings.push({
      file: A11Y_SCOPES,
      line: 1,
      rule: "a11y-scope-stale",
      message: `${key} is no longer set; remove it from ${A11Y_SCOPES}.`,
    });
  }
  if (listed.size !== ledger.length) {
    findings.push({ file: A11Y_SCOPES, line: 1, rule: "a11y-scope-duplicate", message: "The ledger lists a scope more than once." });
  }
  if (!found.has(`${A11Y_PREVIEW}::preview rule:region`)) {
    findings.push({
      file: A11Y_PREVIEW,
      line: 1,
      rule: "a11y-region-default",
      message: 'The preview turns region off for every story: config.rules [{ id: "region", enabled: false }], with its reason.',
    });
  }
  return findings;
}

function a11yBaselineFindings(
  exemptions: readonly string[],
  baseline: readonly string[],
  previewSource: string,
): Finding[] {
  const findings: Finding[] = [];
  const listed = new Set(baseline);
  const found = new Set(exemptions);

  // Comments are masked first, so a commented-out default cannot stand in for the live one. The
  // block may also carry the preview's scoped rules (read by a11yScopes), and nothing else.
  const livePreview = maskComments(previewSource);
  const previewBlocks = [...livePreview.matchAll(/(?:\ba11y|(["'])a11y\1)\s*:\s*\{/g)].map(
    (match) =>
      extractObjectBlock(livePreview, (match.index ?? 0) + match[0].length - 1)?.block ?? "",
  );
  const failsOnAxe = (block: string) =>
    /^\{\s*(?:test|(["'])test\1)\s*:\s*["']error["']\s*,?\s*(?:(?:config|(["'])config\2)\s*:\s*\{[\s\S]*\}\s*,?\s*)?\}$/.test(
      block,
    ) && !/(?:\b(?:disable|manual)|(["'])(?:disable|manual)\1)\s*:/.test(block);
  if (previewBlocks.length !== 1 || !failsOnAxe(previewBlocks[0])) {
    findings.push({
      file: A11Y_PREVIEW,
      line: 1,
      rule: "a11y-error-default",
      message:
        'The Storybook preview must keep parameters.a11y = { test: "error" }, with nothing beside it but its config.rules.',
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

/** Entries the base branch's copy of a shrink-only list lacks; none when the base has no copy. */
function a11yListGrowth(
  path: string,
  current: readonly string[],
  read: (json: string) => readonly string[],
): Finding[] {
  const git = (...args: string[]) =>
    spawnSync("git", args, { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const resolves = (ref: string) => git("rev-parse", "--verify", "--quiet", `${ref}^{commit}`).status === 0;
  const required = process.env.STORY_A11Y_BASELINE_BASE_REF;
  const base = required ? (resolves(required) ? required : undefined) : resolves("origin/develop") ? "origin/develop" : undefined;
  if (required && base !== required) {
    return [
      {
        file: path,
        line: 1,
        rule: "a11y-todo-baseline-base",
        message: `The base ${required} is not available, so ${path} cannot be compared with it.`,
      },
    ];
  }
  if (!base) return [];
  const ref = git("merge-base", "HEAD", base).stdout.trim() || base;
  const shown = git("show", `${ref}:${path}`);
  // Before the list existed on the base branch there is nothing to grow from.
  if (shown.status !== 0) return [];
  const previous = new Set(read(shown.stdout));
  // A moved story keeps its entry, as long as the entry for its old path left the list with it.
  const listed = new Set(current);
  const movedFrom = new Map<string, string>();
  const renames = git("diff", "-M", "--diff-filter=R", "--name-status", "-z", ref).stdout.split("\0");
  for (let index = 0; index + 2 < renames.length; index += 3) movedFrom.set(renames[index + 2], renames[index + 1]);
  const kept = (key: string) => {
    const [file, ...rest] = key.split("::");
    const from = movedFrom.get(file);
    const original = from && [from, ...rest].join("::");
    return Boolean(original) && previous.has(original as string) && !listed.has(original as string);
  };
  return current
    .filter((key) => !previous.has(key) && !kept(key))
    .map((key) => ({
      file: path,
      line: 1,
      rule: path === A11Y_BASELINE ? "a11y-todo-baseline-growth" : "a11y-scope-growth",
      message: `${key} is not in ${base}'s copy of ${path}. Fix the story's violations instead of adding it; the list only shrinks.`,
    }));
}

function checkA11yBaseline(storyFiles: readonly string[]): { findings: Finding[]; scopeCount: number } {
  const baseline = JSON.parse(readFileSync(join(REPO_ROOT, A11Y_BASELINE), "utf8")) as {
    stories: string[];
  };
  const scanned = storyFiles.map((file) =>
    a11yExemptions(file, readFileSync(join(REPO_ROOT, file), "utf8")),
  );
  const exemptions = scanned.flatMap((result) => result.keys);
  const scopes = [
    a11yScopes(A11Y_PREVIEW, readFileSync(join(REPO_ROOT, A11Y_PREVIEW), "utf8"), true),
    ...storyFiles.map((file) => a11yScopes(file, readFileSync(join(REPO_ROOT, file), "utf8"))),
  ];
  const ledgerPath = join(REPO_ROOT, A11Y_SCOPES);
  const ledger = existsSync(ledgerPath)
    ? (JSON.parse(readFileSync(ledgerPath, "utf8")) as { scopes: string[] }).scopes
    : [];
  const findings = [
    ...scopes.flatMap((result) => result.findings),
    ...a11yScopeLedgerFindings(
      scopes.flatMap((result) => result.keys),
      ledger,
    ),
    ...a11yListGrowth(A11Y_SCOPES, ledger, (json) => (JSON.parse(json) as { scopes: string[] }).scopes),
    ...scanned.flatMap((result) => result.unresolved),
    ...a11yBaselineFindings(
      exemptions,
      baseline.stories,
      readFileSync(join(REPO_ROOT, A11Y_PREVIEW), "utf8"),
    ),
    ...a11yListGrowth(A11Y_BASELINE, baseline.stories, (json) => (JSON.parse(json) as { stories: string[] }).stories),
  ];
  return { findings, scopeCount: scopes.reduce((count, result) => count + result.keys.length, 0) };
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
  const a11y = checkA11yBaseline(a11yFiles);
  const findings = [
    ...files.flatMap((file) => checkFile(file, readFileSync(join(REPO_ROOT, file), "utf8"))),
    ...a11y.findings,
  ];

  console.log("\n--- Storybook Story Quality (design-system stories) ---\n");
  console.log(
    `Checked ${files.length} story file(s), and ${a11yFiles.length} for accessibility opt-outs and ${a11y.scopeCount} scoped axe setting(s).\n`,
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
