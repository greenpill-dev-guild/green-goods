/** @direct-test-command ./check-story-quality.ts */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

const checker = resolve(import.meta.dirname, "check-story-quality.ts");
const PREVIEW = 'const preview = { parameters: { a11y: { test: "error" } } };\nexport default preview;\n';

// Runs the real checker over a fixture tree. It is not a git checkout, so the base-branch growth
// check has no base to read and stays out of these cases.
function check(files, baseline = []) {
  const root = mkdtempSync(join(tmpdir(), "story-quality-"));
  try {
    const tree = {
      "packages/shared/.storybook/preview.tsx": PREVIEW,
      "scripts/data/storybook-a11y-todo-baseline.json": JSON.stringify({ stories: baseline }),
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

const TS_STORY = "packages/admin/src/components/Probe.stories.ts";
const TSX_STORY = "packages/client/src/components/Probe.stories.tsx";

test("an unlisted opt-out in a .stories.ts file fails", () => {
  const result = check({ [TS_STORY]: story("Plain", '{ a11y: { test: "todo" } }') });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /\[a11y-todo-baseline\] packages\/admin\/src\/components\/Probe\.stories\.ts::Plain skips axe failures/);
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
    'const preview = { parameters: {\n  // a11y: { test: "error" },\n  a11y: { test: "todo" },\n} };\nexport default preview;\n';
  const downgraded = check({ "packages/shared/.storybook/preview.tsx": commented });
  assert.equal(downgraded.status, 1, downgraded.output);
  assert.match(downgraded.output, /\[a11y-error-default\]/);
  const trailing = 'const preview = { parameters: { a11y: { test: "error", } } };\nexport default preview;\n';
  const passed = check({ "packages/shared/.storybook/preview.tsx": trailing });
  assert.equal(passed.status, 0, passed.output);
});
