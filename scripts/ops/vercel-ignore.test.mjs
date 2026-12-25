import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { clearRepositoryLocalGitVariables, fixtureGitEnvironment } from "../lib/dev-shared.js";
import { changedBetween, decide, isInput, SITES } from "./vercel-ignore.mjs";
import { pickBun, pinnedBun } from "./vercel-install.mjs";

// A hook's GIT_DIR outranks `cwd`, so without this `changedBetween` reads the repository being
// pushed instead of the fixture the test builds.
clearRepositoryLocalGitVariables();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFileSync(resolve(ROOT, path), "utf8");
const sitesBuiltFor = (path) => Object.keys(SITES).filter((site) => isInput(site, path));

const compared = { site: "docs", ref: "feature/x", base: "aaaaaaa", head: "bbbbbbb" };

test("skips only when the comparison is known and misses every input", () => {
  assert.equal(decide({ ...compared, changed: ["tests/e2e/login.spec.ts"] }).build, false);

  const mustBuild = [
    { ...compared, changed: ["docs/docs/intro.mdx"] },
    { ...compared, changed: null },
    { ...compared, base: null, changed: [] },
    { ...compared, head: null, changed: [] },
    { ...compared, base: compared.head, changed: [] },
    { ...compared, ref: "main", changed: [] },
    { ...compared, ref: undefined, changed: [] },
    { ...compared, site: "marketing", changed: [] },
    { ...compared, site: undefined, changed: [] },
    { ...compared, site: "constructor", changed: [] },
  ];
  for (const input of mustBuild) assert.equal(decide(input).build, true, JSON.stringify(input));
});

test("paths no site is built from rebuild nothing", () => {
  for (const path of [
    "tests/e2e/login.spec.ts",
    ".claude/skills/plan/SKILL.md",
    ".plans/active/feature/plan.md",
    ".github/workflows/client.yml",
    "AGENTS.md",
    "scripts/quality/check-ontology.mjs",
    "packages/agent/src/index.ts",
    "packages/indexer/schema.graphql",
    "packages/contracts/src/GardenToken.sol",
  ]) {
    assert.deepEqual(sitesBuiltFor(path), [], path);
  }
});

test("each site rebuilds for what it ships and nothing else", () => {
  const expected = {
    "packages/admin/src/views/Garden/index.tsx": ["admin", "design"],
    "packages/client/src/views/Home/index.tsx": ["client", "design"],
    "packages/admin/vercel.json": ["admin"],
    "packages/shared/src/hooks/useWork.ts": ["client", "admin", "design"],
    "packages/shared/src/hooks/useWork.test.ts": [],
    "packages/shared/src/components/Button/Button.stories.tsx": ["design"],
    "packages/shared/.storybook/main.ts": ["design"],
    "packages/shared/AGENTS.md": ["design"],
    "packages/contracts/deployments/42161-latest.json": ["client", "admin", "design"],
    "scripts/ops/staging-posthog-sourcemaps.ts": ["client", "admin"],
    "scripts/ops/upload-sourcemaps.js": ["client", "admin"],
    "docs/docs/intro.mdx": ["docs"],
    "scripts/data/qa-test-catalog.json": ["qa"],
    "bun.lock": ["client", "admin", "design", "docs", "qa"],
    "scripts/ops/vercel-ignore.mjs": ["client", "admin", "design", "docs", "qa"],
  };
  for (const [path, sites] of Object.entries(expected)) {
    assert.deepEqual(sitesBuiltFor(path), sites, path);
  }
});

test("covers the files each build reads from outside its own directory", () => {
  const designAssets = [
    ...read("packages/shared/.storybook/prepare-design-assets.mjs").matchAll(
      /^\s*from: "([^"]+)"/gm
    ),
  ].map((match) => match[1]);
  assert.ok(designAssets.length >= 5, "design assets not found; update this reader");
  for (const path of designAssets) assert.ok(isInput("design", path), `design reads ${path}`);

  const designFolders = [
    ...read("packages/shared/.storybook/prepare-design-assets.mjs").matchAll(
      /^const \w+Directory = "([^"]+\/)";/gm
    ),
  ].map((match) => match[1]);
  assert.ok(designFolders.length >= 1, "design asset folders not found; update this reader");
  for (const folder of designFolders) {
    assert.ok(isInput("design", `${folder}hero-example.webp`), `design reads ${folder}`);
  }

  const storyRoots = [
    ...read("packages/shared/.storybook/main.ts").matchAll(/"(?:\.\.\/)+(packages\/[^"*]+)\*\*/g),
  ].map((match) => match[1]);
  assert.ok(storyRoots.length >= 2, "story globs not found; update this reader");
  for (const root of storyRoots) {
    assert.ok(isInput("design", `${root}Example.stories.tsx`), `design globs ${root}`);
  }

  const qaReads = [
    ...read("packages/qa/build.mjs").matchAll(/path\.join\(\s*repoRoot,((?:\s*"[^"]+",?)+)\s*\)/g),
  ].map((match) => [...match[1].matchAll(/"([^"]+)"/g)].map((part) => part[1]).join("/"));
  assert.ok(qaReads.length >= 2, "qa reads not found; update this reader");
  for (const path of qaReads) assert.ok(isInput("qa", path), `qa reads ${path}`);
});

test("a changed file whose name is not plain ASCII still matches its site", () => {
  // git quotes and escapes such names unless it is asked for -z output, and a
  // quoted path matches no input prefix, which would skip a needed build.
  const repo = mkdtempSync(join(tmpdir(), "vercel-ignore-"));
  const env = fixtureGitEnvironment();
  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], { stdio: ["ignore", "pipe", "ignore"], env });
  try {
    git("init", "--quiet", "-b", "main");
    mkdirSync(join(repo, "packages/qa"), { recursive: true });
    writeFileSync(join(repo, "packages/qa/index.html"), "base");
    git("add", "-A");
    git("commit", "--quiet", "-m", "base");

    const accented = "packages/qa/café.ts";
    writeFileSync(join(repo, accented), "x");
    writeFileSync(join(repo, "packages/qa/naïve name.ts"), "y");
    git("add", "-A");
    git("commit", "--quiet", "-m", "unusual");

    const changed = changedBetween("HEAD~1", "HEAD", repo);
    assert.deepEqual(changed, [accented, "packages/qa/naïve name.ts"]);
    for (const path of changed) assert.ok(isInput("qa", path), `qa is built from ${path}`);
    assert.equal(decide({ site: "qa", ref: "feature/x", base: "a", head: "b", changed }).build, true);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("every site's vercel.json calls this step with a site it knows", () => {
  const roots = {
    client: "packages/client",
    admin: "packages/admin",
    design: "packages/shared",
    docs: "docs",
    qa: "packages/qa",
  };
  assert.deepEqual(Object.keys(roots).sort(), Object.keys(SITES).sort());
  for (const [site, root] of Object.entries(roots)) {
    const { ignoreCommand } = JSON.parse(read(`${root}/vercel.json`));
    const [, script, calledSite] = /^node (\S+) (\S+)$/.exec(ignoreCommand ?? "") ?? [];
    assert.equal(calledSite, site, `${root}/vercel.json`);
    assert.ok(existsSync(resolve(ROOT, root, script)), `${root}/vercel.json -> ${script}`);
    assert.equal(resolve(ROOT, root, script), resolve(ROOT, "scripts/ops/vercel-ignore.mjs"));
  }
});

// Vercel's image Bun can trail the pinned one, and a lockfile the pinned Bun wrote then fails the
// frozen install on every deploy (28 Nov 2026: image 1.3.14, pin 1.4.4).
test("every site installs through vercel-install.mjs, with the Bun the repository pins", () => {
  const roots = {
    client: "packages/client",
    admin: "packages/admin",
    design: "packages/shared",
    docs: "docs",
    qa: "packages/qa",
  };
  for (const [site, root] of Object.entries(roots)) {
    const { installCommand } = JSON.parse(read(`${root}/vercel.json`));
    const call = /node (\S*vercel-install\.mjs)(.*)$/.exec(installCommand ?? "");
    assert.ok(call, `${root}/vercel.json installs through vercel-install.mjs`);
    assert.doesNotMatch(installCommand, /\bbun install\b/, `${root}/vercel.json calls bun install itself`);
    const cd = /^cd (\S+) &&/.exec(installCommand)?.[1] ?? ".";
    assert.equal(resolve(ROOT, root, cd, call[1]), resolve(ROOT, "scripts/ops/vercel-install.mjs"));
    assert.ok(isInput(site, "scripts/ops/vercel-install.mjs"), `${site} rebuilds when the install step changes`);
  }
  assert.match(JSON.parse(read("packages/qa/vercel.json")).installCommand, /--filter @green-goods\/qa$/);
  assert.match(pinnedBun(JSON.parse(read("package.json"))) ?? "", /^\d+\.\d+\.\d+$/);
});

// The outage's path: the image's Bun differs, npm unpacks the pinned one under @oven/, and only a
// binary that answers with the pinned version is used.
test("the install step picks the unpacked Bun that runs as the pinned version", () => {
  const prefix = mkdtempSync(join(tmpdir(), "bun-pick-"));
  try {
    const bin = (pkg) => join(prefix, "node_modules", "@oven", pkg, "bin", "bun");
    for (const pkg of ["bun-linux-x64", "bun-linux-x64-musl"]) {
      mkdirSync(dirname(bin(pkg)), { recursive: true });
      writeFileSync(bin(pkg), "");
    }
    const versions = { [bin("bun-linux-x64")]: null, [bin("bun-linux-x64-musl")]: "1.4.4" };
    assert.deepEqual(pickBun(prefix, "1.4.4", (b) => versions[b]), {
      bun: bin("bun-linux-x64-musl"),
      tried: [bin("bun-linux-x64"), bin("bun-linux-x64-musl")],
    });
    assert.equal(pickBun(prefix, "1.4.4", () => "1.3.14").bun, null);
    assert.deepEqual(pickBun(join(prefix, "missing"), "1.4.4", () => "1.4.4"), { bun: null, tried: [] });
  } finally {
    rmSync(prefix, { recursive: true, force: true });
  }
});

test("the install step needs an exact Bun pin", () => {
  assert.equal(pinnedBun({ packageManager: "bun@1.4.4" }), "1.4.4");
  assert.equal(pinnedBun({ packageManager: "bun@^1.4.4" }), null);
  assert.equal(pinnedBun({ packageManager: "npm@11.0.0" }), null);
  assert.equal(pinnedBun({}), null);
});

// Preview builds stay off to hold build cost down; alpha is the one preview branch that builds.
// Vercel reads this rule from the branch being pushed, so it guards every branch cut after it.
test("the App and the Hub build only main, develop and alpha", () => {
  for (const root of ["packages/client", "packages/admin"]) {
    const { git } = JSON.parse(read(`${root}/vercel.json`));
    assert.deepEqual(
      git?.deploymentEnabled,
      { "**": false, main: true, develop: true, alpha: true },
      `${root}/vercel.json`
    );
  }
});

test("alpha's first deployment builds even when nothing it is built from differs from develop", () => {
  const alpha = { ...compared, site: "client", ref: "alpha", changed: ["docs/docs/intro.mdx"] };
  assert.equal(decide(alpha).build, true);
  // Later pushes compare with alpha's own last deployment, like any other branch.
  assert.equal(decide({ ...alpha, previous: "ccccccc" }).build, false);
  assert.equal(decide({ ...alpha, ref: "feature/x" }).build, false);
});
