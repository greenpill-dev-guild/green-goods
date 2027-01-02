import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { RequestHandler, ScenarioBuilder } from "./qa-injection";
import {
  caseIdOf,
  handlersOf,
  loadInjectedState,
  loadScenarioRegistries,
  mergeScenarios,
  registriesOf,
} from "./qa-registries";

const SUITE = join(import.meta.dirname, "..", "production-qa");
const build: ScenarioBuilder = async () => ({ summary: "test" });
/** Loading every registry and handler module takes a few seconds, more on a busy machine. */
const LOADS_MODULES = 30_000;

describe("injected-state discovery", () => {
  it(
    "finds every registry the suite's qa-scenarios files declare, and merges every case",
    async () => {
      // What the files declare, read from their source rather than kept as a list here.
      const declared = readdirSync(SUITE)
        .filter((file) => /^qa-scenarios.*\.ts$/.test(file) && !file.endsWith(".test.ts"))
        .flatMap((file) =>
          [
            ...readFileSync(join(SUITE, file), "utf8").matchAll(
              /^export const (\w+_SCENARIOS)\b/gm
            ),
          ].map(([, name]) => `${name} in ${file}`)
        )
        .sort();
      const registries = await loadScenarioRegistries();
      expect(registries.map(({ name, file }) => `${name} in ${file}`).sort()).toEqual(declared);
      expect(registries.length).toBeGreaterThanOrEqual(8);
      const { scenarios } = await loadInjectedState();
      const cases = registries.reduce((sum, r) => sum + Object.keys(r.scenarios).length, 0);
      expect(Object.keys(scenarios)).toHaveLength(cases);
    },
    LOADS_MODULES
  );

  // The walk never reconnects or uploads, so its pass must not be filed as DOCS-040's.
  it(
    "files the offline unsent-work walk, and its device rows, under its own name and not DOCS-040",
    async () => {
      const spec = readFileSync(join(SUITE, "docs.spec.ts"), "utf8");
      const title = spec.match(/\btest\(`([^`]*on a device with unsent work)`/)?.[1] ?? "";
      expect(title).toContain(" DOCS-040 ");
      expect(caseIdOf(title)).toBe("QA-GUIDE-UNSENT-WORK");
      const { scenarios } = await loadInjectedState();
      expect(scenarios).toHaveProperty("QA-GUIDE-UNSENT-WORK");
      expect(scenarios).not.toHaveProperty("DOCS-040");
    },
    LOADS_MODULES
  );

  it("refuses a case two registries claim, naming both", () => {
    expect(() =>
      mergeScenarios([
        { file: "qa-scenarios-a.ts", name: "A_SCENARIOS", scenarios: { "PWA-001": build } },
        { file: "qa-scenarios-b.ts", name: "B_SCENARIOS", scenarios: { "PWA-001": build } },
      ])
    ).toThrow(
      "PWA-001 has two injected-state scenarios: A_SCENARIOS in qa-scenarios-a.ts and B_SCENARIOS in qa-scenarios-b.ts."
    );
  });

  it("refuses a registry file with no registry, or a registry that is not scenario builders", () => {
    expect(() => registriesOf("qa-scenarios-x.ts", { helper: build })).toThrow(
      "qa-scenarios-x.ts exports no *_SCENARIOS registry."
    );
    expect(() => registriesOf("qa-scenarios-x.ts", { X_SCENARIOS: { "ADM-1": 3 } })).toThrow(
      "qa-scenarios-x.ts: X_SCENARIOS is not a record of scenario builders."
    );
  });

  it(
    "finds the EAS, chain and receipt handlers, and refuses two handlers for one part",
    async () => {
      const { handlers } = await loadInjectedState();
      expect(handlers.map((handler) => handler.name)).toEqual(
        expect.arrayContaining(["chain", "eas", "receipt"])
      );
      const handler: RequestHandler = {
        name: "eas",
        matches: () => false,
        answer: async () => false,
      };
      expect(() =>
        handlersOf([
          { file: "qa-injection-a.ts", exports: { aHandler: handler } },
          { file: "qa-injection-b.ts", exports: { bHandler: handler } },
        ])
      ).toThrow(
        'Two request handlers read the "eas" part: aHandler in qa-injection-a.ts and bHandler in qa-injection-b.ts.'
      );
    },
    LOADS_MODULES
  );
});
