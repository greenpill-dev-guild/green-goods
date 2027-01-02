// Finds the injected-state scenario registries and request handlers by file name and export name, so
// adding one is a new file and no shared list changes:
// - a registry is a `tests/production-qa/qa-scenarios*.ts` module; each export whose name ends in
//   `_SCENARIOS` is a `Record<string, ScenarioBuilder>` keyed by catalog case ID;
// - a handler is a `tests/fixtures/qa-injection-*.ts` module's export whose name ends in `Handler`, a
//   `RequestHandler` that answers one kind of request from its part of `Scenario.extensions`.
// The production QA suite loads as ES modules (package.json "type": "module"), so the modules are
// read with `import()`; qa-test.ts awaits this once, at the top level.
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { RequestHandler, ScenarioBuilder } from "./qa-injection";

const FIXTURES = dirname(fileURLToPath(import.meta.url));
const SUITE = join(FIXTURES, "..", "production-qa");
const REGISTRY_FILE = /^qa-scenarios(?:-[a-z0-9-]+)?\.ts$/;
const HANDLER_FILE = /^qa-injection-[a-z0-9-]+\.ts$/;

/**
 * The ID a test's receipt and injected scenario go by: the catalog Test ID or `QA-` check name its
 * title starts with. An ID later in the title only says which case a supporting check helps.
 */
export function caseIdOf(title: string): string {
  return title.match(/^([A-Z]+(?:-[A-Z0-9]+)+)\s/)?.[1] ?? "case";
}

/** One `*_SCENARIOS` export, with the file it came from. */
export interface ScenarioRegistry {
  file: string;
  name: string;
  scenarios: Record<string, ScenarioBuilder>;
}

/** The modules in `dir` whose file names match, in file-name order, each with its exports. */
async function modules(dir: string, file: RegExp) {
  const names = readdirSync(dir)
    .filter((name) => file.test(name))
    .sort();
  return Promise.all(
    names.map(async (name) => ({
      file: name,
      exports: (await import(pathToFileURL(join(dir, name)).href)) as Record<string, unknown>,
    }))
  );
}

/**
 * The scenario registries one module exports. A registry module that exports none, or a
 * `_SCENARIOS` export whose entries are not scenario builders, is a mistake, so it throws rather
 * than leaving its cases without a scenario.
 */
export function registriesOf(file: string, exports: Record<string, unknown>): ScenarioRegistry[] {
  const registries: ScenarioRegistry[] = [];
  for (const [name, value] of Object.entries(exports)) {
    if (!name.endsWith("_SCENARIOS")) continue;
    if (
      !value ||
      typeof value !== "object" ||
      !Object.values(value).every((build) => typeof build === "function")
    )
      throw new Error(`${file}: ${name} is not a record of scenario builders.`);
    registries.push({ file, name, scenarios: value as Record<string, ScenarioBuilder> });
  }
  if (!registries.length) throw new Error(`${file} exports no *_SCENARIOS registry.`);
  return registries;
}

/** Every case's scenario, refusing a case ID two registries claim, and naming both. */
export function mergeScenarios(
  registries: readonly ScenarioRegistry[]
): Record<string, ScenarioBuilder> {
  const merged: Record<string, ScenarioBuilder> = {};
  const from = new Map<string, string>();
  for (const { file, name, scenarios } of registries)
    for (const [caseId, build] of Object.entries(scenarios)) {
      const here = `${name} in ${file}`;
      const earlier = from.get(caseId);
      if (earlier)
        throw new Error(`${caseId} has two injected-state scenarios: ${earlier} and ${here}.`);
      from.set(caseId, here);
      merged[caseId] = build;
    }
  return merged;
}

function isHandler(value: unknown): value is RequestHandler {
  const candidate = value as Partial<RequestHandler> | null;
  return (
    !!candidate &&
    typeof candidate.name === "string" &&
    typeof candidate.matches === "function" &&
    typeof candidate.answer === "function"
  );
}

/**
 * The request handlers the modules export, in file-name order. Two handlers that read the same part
 * of `Scenario.extensions` would answer from each other's state, so a repeated name throws.
 */
export function handlersOf(
  found: readonly { file: string; exports: Record<string, unknown> }[]
): RequestHandler[] {
  const handlers: RequestHandler[] = [];
  const from = new Map<string, string>();
  for (const { file, exports } of found)
    for (const [name, value] of Object.entries(exports)) {
      if (!name.endsWith("Handler")) continue;
      if (!isHandler(value)) throw new Error(`${file}: ${name} is not a request handler.`);
      const earlier = from.get(value.name);
      if (earlier)
        throw new Error(
          `Two request handlers read the "${value.name}" part: ${earlier} and ${name} in ${file}.`
        );
      from.set(value.name, `${name} in ${file}`);
      handlers.push(value);
    }
  return handlers;
}

/** The suite's scenario registries, each with its file. */
export async function loadScenarioRegistries(dir: string = SUITE): Promise<ScenarioRegistry[]> {
  return (await modules(dir, REGISTRY_FILE)).flatMap(({ file, exports }) =>
    registriesOf(file, exports)
  );
}

/** Every case's injected-state scenario, and the handlers that answer requests outside the indexer. */
export async function loadInjectedState(): Promise<{
  scenarios: Record<string, ScenarioBuilder>;
  handlers: RequestHandler[];
}> {
  const [registries, handlerModules] = await Promise.all([
    loadScenarioRegistries(),
    modules(FIXTURES, HANDLER_FILE),
  ]);
  return { scenarios: mergeScenarios(registries), handlers: handlersOf(handlerModules) };
}
