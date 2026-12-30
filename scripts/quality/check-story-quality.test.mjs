/** @direct-test-command ./check-story-quality.ts */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fixtureGitEnvironment } from "../lib/dev-shared.js";

const checker = resolve(import.meta.dirname, "check-story-quality.ts");
const PREVIEW =
  'const preview = { parameters: { a11y: {\n  test: "error",\n  // A story has no page landmarks.\n  config: { rules: [{ id: "region", enabled: false }] },\n} } };\nexport default preview;\n';
const PREVIEW_SCOPE = "packages/shared/.storybook/preview.tsx::preview rule:region";

// Runs the real checker over a fixture tree. It is not a git checkout, so the base-branch growth
// check has no base to read and stays out of these cases.
function check(files, baseline = [], scopes = [PREVIEW_SCOPE]) {
  const root = mkdtempSync(join(tmpdir(), "story-quality-"));
  try {
    const tree = {
      "packages/shared/.storybook/preview.tsx": PREVIEW,
      "scripts/data/storybook-a11y-todo-baseline.json": JSON.stringify({ stories: baseline }),
      "scripts/data/storybook-a11y-scoped-rules.json": JSON.stringify({ scopes }),
      ...files,
    };
    for (const [path, content] of Object.entries(tree)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    const { STORY_A11Y_BASELINE_BASE_REF: _base, ...env } = process.env;
    const result = spawnSync("bun", ["run", checker], {
      encoding: "utf8",
      env: { ...env, STORY_QUALITY_ROOT: root },
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function story(name, parameters) {
  return `const meta = { title: "Fixture" };\nexport default meta;\nexport const ${name} = {\n  parameters: ${parameters},\n};\n`;
}

const TS_STORY = "packages/hub/src/components/Probe.stories.ts";
const TSX_STORY = "packages/app/src/components/Probe.stories.tsx";

test("an unlisted opt-out in a .stories.ts file fails", () => {
  const result = check({ [TS_STORY]: story("Plain", '{ a11y: { test: "todo" } }') });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /\[a11y-todo-baseline\] packages\/hub\/src\/components\/Probe\.stories\.ts::Plain skips axe failures/);
});

test("quoted keys, template literals, disable and manual mode all count as opt-outs", () => {
  const optOuts = [
    '{ "a11y": { "test": "off" } }',
    "{ a11y: { 'test': \"todo\" } }",
    "{ a11y: { test: `off` } }",
    "{ a11y: { disable: true } }",
    '{ "a11y": { "disable": true } }',
  ];
  for (const parameters of optOuts) {
    const result = check({ [TSX_STORY]: story("Quoted", parameters) });
    assert.equal(result.status, 1, `${parameters}\n${result.output}`);
    assert.match(result.output, /Probe\.stories\.tsx::Quoted skips axe failures/);
  }
  const manual = check({
    [TSX_STORY]: story("Quoted", '{}').replace("parameters: {},", "parameters: {},\n  globals: { a11y: { manual: true } },"),
  });
  assert.equal(manual.status, 1, manual.output);
  assert.match(manual.output, /Probe\.stories\.tsx::Quoted skips axe failures/);
  for (const parameters of ["{ a11y: { disable: false } }", "{ a11y: { disable: false as const } }"]) {
    const kept = check({ [TSX_STORY]: story("Quoted", parameters) });
    assert.equal(kept.status, 0, `${parameters}\n${kept.output}`);
  }
  const manualOff = check({
    [TSX_STORY]: story("Quoted", "{}").replace("parameters: {},", "parameters: {},\n  globals: { a11y: { manual: false as const } },"),
  });
  assert.equal(manualOff.status, 0, manualOff.output);
});

test("a listed opt-out passes, and a listed story that no longer opts out fails", () => {
  const key = `${TS_STORY}::Plain`;
  const listed = check({ [TS_STORY]: story("Plain", '{ a11y: { test: "todo" } }') }, [key]);
  assert.equal(listed.status, 0, listed.output);
  const fixed = check({ [TS_STORY]: story("Plain", "{}") }, [key]);
  assert.equal(fixed.status, 1, fixed.output);
  assert.match(fixed.output, /\[a11y-todo-baseline-stale\] .*Probe\.stories\.ts::Plain no longer skips axe failures/);
  // A setting that is only commented out or documented is not live, so its entry is stale too.
  for (const parameters of ['{ /* was a11y: { test: "todo" } */ }', '{\n    // a11y: { test: "todo" },\n  }']) {
    const commented = check({ [TS_STORY]: story("Plain", parameters) }, [key]);
    assert.equal(commented.status, 1, `${parameters}\n${commented.output}`);
    assert.match(commented.output, /\[a11y-todo-baseline-stale\] .*::Plain no longer skips axe failures/);
  }
});

test("the preview must keep failing stories on axe violations", () => {
  const result = check({ "packages/shared/.storybook/preview.tsx": PREVIEW.replace('"error"', '"todo"') });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /\[a11y-error-default\]/);
});

test("an a11y test value the check cannot read fails, beside the literal control", () => {
  const variable = check({
    [TSX_STORY]: `const mode = "off" as const;\n${story("Indirect", "{ a11y: { test: mode } }")}`,
  });
  assert.equal(variable.status, 1, variable.output);
  assert.match(variable.output, /\[a11y-test-unresolved\] .*string literal/);
  for (const value of ["`${mode}`", '"of" + "f"', "pick()", '"error"\n        === mode ? "error" : "off"']) {
    const indirect = check({ [TSX_STORY]: `const mode = "off" as const;\n${story("Indirect", `{ a11y: { test: ${value} } }`)}` });
    assert.equal(indirect.status, 1, `${value}\n${indirect.output}`);
    assert.match(indirect.output, /\[a11y-test-unresolved\]/);
  }
  const asConst = check({ [TSX_STORY]: story("AsConst", '{ a11y: { test: "error" as const } }') });
  assert.equal(asConst.status, 0, asConst.output);
  for (const commented of ['{ a11y: { test: "error" /* fail on axe */ } }', '{ a11y: { test: "error" /* fail on axe, not warnings } */ } }', '{ a11y: {\n    test: "error", // fail on axe\n  } }']) {
    const result = check({ [TSX_STORY]: story("Commented", commented) });
    assert.equal(result.status, 0, `${commented}\n${result.output}`);
  }
  const literal = check({ [TSX_STORY]: story("Literal", '{ a11y: { test: "off" } }') }, [`${TSX_STORY}::Literal`]);
  assert.equal(literal.status, 0, literal.output);
});

test("the preview check reads live code: a commented default fails and a trailing comma passes", () => {
  const commented =
    'const preview = { parameters: {\n  // a11y: { test: "error" },\n  a11y: { test: "todo", config: { rules: [{ id: "region", enabled: false }] } },\n} };\nexport default preview;\n';
  const downgraded = check({ "packages/shared/.storybook/preview.tsx": commented });
  assert.equal(downgraded.status, 1, downgraded.output);
  assert.match(downgraded.output, /\[a11y-error-default\]/);
  const trailing =
    'const preview = { parameters: { a11y: { test: "error", config: { rules: [\n  { id: "region", enabled: false }, // a story has no landmarks\n] }, } } };\nexport default preview;\n';
  const passed = check({ "packages/shared/.storybook/preview.tsx": trailing });
  assert.equal(passed.status, 0, passed.output);
});

const SCOPED = `${TSX_STORY}::Scoped`;

test("a scoped rule passes with a reason beside it and a ledger entry, and fails without either", () => {
  const scoped = '{ a11y: { config: {\n    // Several app bars side by side in one catalog.\n    rules: [{ id: "landmark-unique", enabled: false }],\n  } } }';
  const listed = check({ [TSX_STORY]: story("Scoped", scoped) }, [], [PREVIEW_SCOPE, `${SCOPED} rule:landmark-unique`]);
  assert.equal(listed.status, 0, listed.output);

  const unlisted = check({ [TSX_STORY]: story("Scoped", scoped) });
  assert.equal(unlisted.status, 1, unlisted.output);
  assert.match(unlisted.output, /\[a11y-scope-unlisted\] .*::Scoped rule:landmark-unique/);

  const bare = '{ a11y: { config: { rules: [{ id: "heading-order", enabled: false }] } } }';
  const noReason = check({ [TSX_STORY]: story("Scoped", bare) }, [], [PREVIEW_SCOPE, `${SCOPED} rule:heading-order`]);
  assert.equal(noReason.status, 1, noReason.output);
  assert.match(noReason.output, /\[a11y-scope-reason\]/);

  const stale = check({ [TSX_STORY]: story("Scoped", "{}") }, [], [PREVIEW_SCOPE, `${SCOPED} rule:heading-order`]);
  assert.equal(stale.status, 1, stale.output);
  assert.match(stale.output, /\[a11y-scope-stale\] .*::Scoped rule:heading-order is no longer set/);
});

test("a story may turn off only the misfiring rules, and never turns region back on", () => {
  const contrast = '{ a11y: { config: {\n    // Too faint to fix today, says nobody.\n    rules: [{ id: "color-contrast", enabled: false }],\n  } } }';
  const blocked = check({ [TSX_STORY]: story("Scoped", contrast) });
  assert.equal(blocked.status, 1, blocked.output);
  assert.match(blocked.output, /\[a11y-scope-rule\] color-contrast may not be turned off on a story/);

  const region = check({ [TSX_STORY]: story("Scoped", '{ a11y: { config: { rules: [{ id: "region", enabled: true }] } } }') });
  assert.equal(region.status, 1, region.output);
  assert.match(region.output, /\[a11y-region-enabled\]/);

  // Turning a rule on, as several meta blocks do, is no scope at all.
  const on = check({ [TSX_STORY]: story("Scoped", '{ a11y: { config: { rules: [{ id: "button-name", enabled: true }] } } }') });
  assert.equal(on.status, 0, on.output);

  const noRegion = check({ "packages/shared/.storybook/preview.tsx": 'const preview = { parameters: { a11y: { test: "error" } } };\nexport default preview;\n' }, [], []);
  assert.equal(noRegion.status, 1, noRegion.output);
  assert.match(noRegion.output, /\[a11y-region-default\]/);
});

test("settings the check cannot count fail: options, runOnly, computed rules, an include and non-literal values", () => {
  const unreadable = [
    '{ a11y: { config: AXE_CONFIG } }',
    '{ a11y: { config: { ...AXE_CONFIG } } }',
    '{ a11y: A11Y_PARAMETERS }',
    '{ a11y: { ...A11Y_PARAMETERS, test: "todo" } }',
    '{ a11y: { options: { rules: { "heading-order": { enabled: false } } } } }',
    '{ a11y: { options: { runOnly: ["wcag2a"] } } }',
    '{ a11y: { config: { rules: OFF_RULES } } }',
    '{ a11y: { config: { rules: [{ id: rule, enabled: false }] } } }',
    '{ a11y: { config: { disableOtherRules: true, rules: [] } } }',
    '{ a11y: { context: { include: ["#storybook-root"] } } }',
    '{ a11y: { context: "#storybook-root" } }',
  ];
  for (const parameters of unreadable) {
    const result = check({ [TSX_STORY]: story("Scoped", parameters) });
    assert.equal(result.status, 1, `${parameters}\n${result.output}`);
    assert.match(result.output, /\[a11y-scope-unresolved\]/, parameters);
  }
});

test("an excluded selector counts as a scope with its reason and ledger entry", () => {
  const exclude = '{ a11y: {\n    // The wallet library draws this modal.\n    context: { exclude: ["#__OPENFORT__"] },\n  } }';
  const listed = check({ [TSX_STORY]: story("Scoped", exclude) }, [], [PREVIEW_SCOPE, `${SCOPED} exclude:#__OPENFORT__`]);
  assert.equal(listed.status, 0, listed.output);
  const unlisted = check({ [TSX_STORY]: story("Scoped", exclude) });
  assert.equal(unlisted.status, 1, unlisted.output);
  assert.match(unlisted.output, /\[a11y-scope-unlisted\] .*::Scoped exclude:#__OPENFORT__/);
});

test("a moved story keeps its baseline entry, and a second story there is still growth", (t) => {
  const root = mkdtempSync(join(tmpdir(), "story-quality-move-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const old = "packages/client/src/components/Probe.stories.tsx";
  const todo = '{ a11y: { test: "todo" } }';
  const list = (...stories) => writeFileSync(join(root, "scripts/data/storybook-a11y-todo-baseline.json"), JSON.stringify({ stories }));
  for (const folder of ["packages/shared/.storybook", "packages/client/src/components", "scripts/data"]) mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, "packages/shared/.storybook/preview.tsx"), PREVIEW);
  writeFileSync(join(root, "scripts/data/storybook-a11y-scoped-rules.json"), JSON.stringify({ scopes: [PREVIEW_SCOPE] }));
  writeFileSync(join(root, old), story("Plain", todo));
  list(`${old}::Plain`);
  const { STORY_A11Y_BASELINE_BASE_REF: _base, ...environment } = fixtureGitEnvironment();
  const git = (...args) => assert.equal(spawnSync("git", args, { cwd: root, env: environment }).status, 0, args.join(" "));
  const run = () => {
    const result = spawnSync("bun", ["run", checker], { encoding: "utf8", env: { ...environment, STORY_QUALITY_ROOT: root } });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  };
  git("init");
  git("add", ".");
  git("commit", "-m", "seed the base");
  git("update-ref", "refs/remotes/origin/develop", "HEAD");
  renameSync(join(root, "packages/client"), join(root, "packages/app"));
  list(`${TSX_STORY}::Plain`);
  git("add", ".");
  const moved = run();
  assert.equal(moved.status, 0, moved.output);

  writeFileSync(join(root, TSX_STORY), `${story("Plain", todo)}export const Second = {\n  parameters: ${todo},\n};\n`);
  list(`${TSX_STORY}::Plain`, `${TSX_STORY}::Second`);
  git("add", ".");
  const grown = run();
  assert.equal(grown.status, 1, grown.output);
  assert.match(grown.output, /a11y-todo-baseline-growth\][^\n]*Probe\.stories\.tsx::Second/);
  assert.doesNotMatch(grown.output, /baseline-growth\][^\n]*::Plain/);
});
