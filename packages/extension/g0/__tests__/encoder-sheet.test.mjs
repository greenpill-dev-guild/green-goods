import { describe, expect, it } from "vitest";
import { browserAgreement, mergeEncoderRerun, phaseFailures } from "../encoder-sheet.mjs";
import { syntheticVector } from "./fake-browser.mjs";

const hostEnvironment = {
  brave: "Brave Browser Beta 1.2.3",
  braveExecutable: "/synthetic/brave",
  headless: true,
  flags: ["--headless"],
  macOS: "1.0",
  darwin: "1.0.0",
  cpu: "Synthetic CPU",
  cores: 8,
  totalMemoryBytes: 1024,
  node: "v1.0.0",
  packages: { "@huggingface/transformers": "1.0.0", "onnxruntime-web": "1.0.0" },
};
const page = { userAgent: "Synthetic/1", hardwareConcurrency: 8, deviceMemory: 16, crossOriginIsolated: true, webgpu: null };
const pinned = { revision: "abc", weights: { file: "model.onnx", sha256: "w" } };
const common = { pinned, fixture: { sha256: "f" } };
const verified = { status: "verified", revision: "abc", ...pinned.weights };
const measured = (n) => ({ n, weights: verified });

// A sheet as run-g0.mjs writes it: every phase failure is listed in the encoder's own record and in
// the run's.
function sheetOf(encoder, { environment = hostEnvironment, startedAt = "2027-01-01T00:00:00Z" } = {}) {
  const results = { encoder: { ...common, ...encoder } };
  results.encoder.failures = phaseFailures(results.encoder);
  return structuredClone({ startedAt, environment, results, failures: results.encoder.failures.map(({ phase, error }) => ({ step: `encoder ${phase}`, error })) });
}
const fullRun = () =>
  sheetOf({
    hub: { sha: "abc" },
    backends: {
      wasm: { environment: page, cold: measured(1), warm: { n: 1, error: "warm timed out" }, constrained: { n: 1, error: "throttle: observed 1.01x" } },
      webgpu: { environment: page, error: "webgpu target closed" },
    },
  });
const rerunOf = (backends, options) => sheetOf({ backends }, { startedAt: "2027-01-02T00:00:00Z", ...options });
const constrainedRerun = (options) => rerunOf({ wasm: { environment: page, cacheBefore: { bytes: 1 }, constrained: measured(2) } }, options);
const merge = (previous, rerun, phases = ["constrained"]) => mergeEncoderRerun(previous, rerun, { phases: new Set(phases), sheetFile: "rerun.json" });

describe("merging a partial encoder rerun", () => {
  it("moves a replaced phase's failure into its superseded record and leaves the others current", () => {
    const { sheet } = merge(fullRun(), constrainedRerun());
    const { wasm } = sheet.results.encoder.backends;
    expect(wasm.constrained).toEqual(measured(2));
    expect(wasm.constrainedSuperseded).toEqual([
      {
        value: { n: 1, error: "throttle: observed 1.01x" },
        failures: [{ phase: "wasm constrained", error: "throttle: observed 1.01x" }],
        supersededBy: "rerun.json",
        supersededAt: "2027-01-02T00:00:00Z",
      },
    ]);
    expect(sheet.results.encoder.failures.map(({ phase }) => phase)).toEqual(["wasm warm", "webgpu"]);
    expect(sheet.failures.map(({ step }) => step).sort()).toEqual(["encoder wasm warm", "encoder webgpu"]);
  });

  it("supersedes everything a rerun backend left, including the error that stopped it", () => {
    const rerun = rerunOf({ webgpu: { environment: page, cold: measured(2), warm: measured(2), offline: measured(2) } });
    const { sheet } = merge(fullRun(), rerun, ["webgpu"]);
    const { webgpu } = sheet.results.encoder.backends;
    expect(webgpu.error).toBeUndefined();
    expect(webgpu.errorSuperseded[0].failures).toEqual([{ phase: "webgpu", error: "webgpu target closed" }]);
    expect(sheet.failures.map(({ step }) => step)).toEqual(["encoder wasm warm", "encoder wasm constrained"]);
  });

  it("keeps every earlier value when a phase is rerun twice, and records each rerun's environment", () => {
    const once = merge(fullRun(), constrainedRerun()).sheet;
    const { sheet } = merge(once, constrainedRerun());
    expect(sheet.results.encoder.backends.wasm.constrainedSuperseded.map(({ value }) => value.n)).toEqual([1, 2]);
    expect(sheet.results.encoder.reruns).toHaveLength(2);
    expect(sheet.results.encoder.reruns[1]).toMatchObject({ phases: ["constrained"], environment: { ...hostEnvironment, pages: { wasm: page } } });
  });

  it.each([
    ["browser", { brave: "Brave Browser Beta 1.2.4" }, "brave:"],
    ["window mode", { headless: false }, "headless:"],
    ["package", { packages: { ...hostEnvironment.packages, "@huggingface/transformers": "1.0.1" } }, "package @huggingface/transformers:"],
    ["unread package version", { packages: { ...hostEnvironment.packages, "onnxruntime-web": null } }, 'package onnxruntime-web: "1.0.0" in the sheet, not recorded in the rerun'],
    ["processor", { cpu: "Another CPU" }, "cpu:"],
    ["memory size", { totalMemoryBytes: 2048 }, "totalMemoryBytes:"],
    ["unrecorded field", { node: undefined }, "node:"],
  ])("refuses a rerun with a different %s and leaves the sheet alone", (_name, change, message) => {
    const previous = fullRun();
    const { sheet, refusal } = merge(previous, constrainedRerun({ environment: { ...hostEnvironment, ...change } }));
    expect(sheet).toBeUndefined();
    expect(refusal).toContain(message);
    expect(previous).toEqual(fullRun());
  });

  it("refuses a different page environment, model revision or fixture", () => {
    const otherGpu = rerunOf({ wasm: { environment: { ...page, webgpu: { vendor: "other" } }, constrained: measured(2) } });
    expect(merge(fullRun(), otherGpu).refusal).toContain("wasm page webgpu:");
    for (const [key, value, message] of [["pinned", { revision: "def" }, "pinned model:"], ["fixture", { sha256: "g" }, "fixture:"]]) {
      const rerun = constrainedRerun();
      rerun.results.encoder[key] = value;
      expect(merge(fullRun(), rerun).refusal).toContain(message);
    }
  });

  it("refuses when either side never recorded an environment", () => {
    const old = fullRun();
    delete old.environment;
    expect(merge(old, constrainedRerun()).refusal).toContain("brave: not recorded in the sheet");
  });

  it.each([
    ["never recorded", undefined],
    ["unverified", { status: "unverified", reason: "the cache was empty" }],
    ["of other bytes", { ...verified, sha256: "other" }],
  ])("refuses a rerun, or a phase the sheet would keep, with weights %s", (_name, weights) => {
    const rerun = constrainedRerun();
    rerun.results.encoder.backends.wasm.constrained.weights = weights;
    expect(merge(fullRun(), rerun).refusal).toContain("not comparable (wasm constrained: weights unverified");
    const previous = fullRun();
    previous.results.encoder.backends.wasm.cold.weights = weights;
    expect(merge(previous, constrainedRerun()).refusal).toContain("not comparable (wasm cold: weights unverified");
  });

  it("refuses to keep a Node check with no verified weights", () => {
    const previous = fullRun();
    previous.results.encoder.node = { comparisons: {} };
    expect(merge(previous, constrainedRerun()).refusal).toContain("node: weights unverified");
  });

  it("refuses a failed rerun and a missing full run", () => {
    const failed = rerunOf({ wasm: { environment: page, constrained: { error: "throttle" } } });
    expect(merge(fullRun(), failed).refusal).toContain("failed or did not run");
    expect(merge(null, constrainedRerun()).refusal).toContain("no full encoder run");
  });
});

describe("the Node check's comparisons after a partial rerun", () => {
  const phase = (offset) => ({ run: { sanity: { queries: [{ id: "q", vector: syntheticVector(768, offset) }], documents: [] } }, weights: verified });
  const backend = (offset) => ({ environment: page, cold: phase(offset), warm: phase(offset), offline: phase(offset) });
  const cosines = (cosine) => [{ id: "q", kind: "query", cosine }];
  const node = (comparisons) => ({ runtime: "onnxruntime-node 1", nodeVersion: "v1", weights: verified, comparisons });
  const full = (extra) => sheetOf({ backends: { wasm: backend(0), webgpu: backend(0) }, node: node({ wasm: cosines(0.99), webgpu: cosines(0.98) }), ...extra });
  const rerun = (encoder) => sheetOf(encoder, { startedAt: "2027-01-02T00:00:00Z" });
  const unavailable = (reason) => ({ comparable: false, reason: expect.stringContaining(reason) });
  const mergedEncoder = (...args) => {
    const { sheet, refusal } = merge(...args);
    expect(refusal).toBeUndefined();
    expect(sheet.failures).toEqual(sheet.results.encoder.failures.map(({ phase: name, error }) => ({ step: `encoder ${name}`, error })));
    return sheet.results.encoder;
  };
  const one = expect.closeTo(1);

  it.each([
    ["wasm", "webgpu"],
    ["webgpu", "wasm"],
  ])("supersedes the %s comparison with its old warm vectors and keeps the %s one", (device, other) => {
    const previous = full();
    const encoder = mergedEncoder(previous, rerun({ backends: { [device]: backend(2) } }), [device]);
    const old = previous.results.encoder.node.comparisons;
    expect(encoder.node.comparisons).toEqual({ [other]: old[other], [device]: unavailable(`rerun with --encoder-phases ${device},node`) });
    expect(encoder.node.comparisonsSuperseded).toEqual({ [device]: [{ value: old[device], failures: [], supersededBy: "rerun.json", supersededAt: "2027-01-02T00:00:00Z" }] });
    expect(encoder.failures).toEqual([{ phase: `node ${device}`, error: expect.stringContaining(`rerun.json replaced the ${device} warm vectors`) }]);
    // The browser's own vectors are all in the sheet, so its agreement is computed again from them.
    expect(encoder.agreement).toEqual({ wasmWarmVsWebgpuWarm: [{ id: "q", cosine: 0 }], wasmColdVsWarm: [{ id: "q", cosine: one }], webgpuColdVsWarm: [{ id: "q", cosine: one }] });
    expect(previous).toEqual(full());
  });

  it("keeps both comparisons when a rerun replaced no warm vectors", () => {
    const encoder = mergedEncoder(full(), constrainedRerun());
    expect(encoder.node).toEqual(full().results.encoder.node);
    expect(encoder.failures).toEqual([]);
  });

  it("takes the rerun's Node comparison and names the earlier Node check the other one came from", () => {
    const wasmAndNode = (cosine) => rerun({ backends: { wasm: backend(2) }, node: node({ wasm: cosines(cosine) }) });
    const once = merge(full(), wasmAndNode(0.5), ["wasm", "node"]).sheet;
    const encoder = mergedEncoder(once, wasmAndNode(0.4), ["wasm", "node"]);
    expect(encoder.node.comparisons).toEqual({ wasm: cosines(0.4), webgpu: cosines(0.98) });
    expect(encoder.node.kept).toEqual({ webgpu: { measuredAt: "2027-01-01T00:00:00Z", runtime: "onnxruntime-node 1", nodeVersion: "v1" } });
    expect(encoder.nodeSuperseded.map(({ value }) => value.comparisons.wasm)).toEqual([cosines(0.99), cosines(0.5)]);
    expect(encoder.failures).toEqual([]);

    // The kept one goes too once its own warm vectors are replaced, and its origin goes with it.
    const last = mergedEncoder(once, rerun({ backends: { webgpu: backend(2) } }), ["webgpu"]);
    expect(last.node.comparisons).toEqual({ wasm: cosines(0.5), webgpu: unavailable("replaced the webgpu warm vectors") });
    expect(last.node.kept).toEqual({});
    expect(last.node.comparisonsSuperseded.webgpu[0]).toMatchObject({ value: cosines(0.98), kept: { measuredAt: "2027-01-01T00:00:00Z" } });
  });

  it("clears an unavailable comparison, and its failure, once a Node check saw the new vectors", () => {
    const once = merge(full(), rerun({ backends: { webgpu: backend(2) } }), ["webgpu"]).sheet;
    const encoder = mergedEncoder(once, rerun({ backends: { webgpu: backend(2) }, node: node({ webgpu: cosines(0.97) }) }), ["webgpu", "node"]);
    expect(encoder.node.comparisons).toEqual({ wasm: cosines(0.99), webgpu: cosines(0.97) });
    expect(encoder.failures).toEqual([]);
    expect(encoder.nodeSuperseded[0].failures.map(({ phase: name }) => name)).toEqual(["node webgpu"]);
  });

  it("does not let a Node check of one backend clear the other's after a failed one", () => {
    const previous = full({ node: { error: "the Node encoder's vector q is not finite" } });
    const encoder = mergedEncoder(previous, rerun({ backends: { wasm: backend(0) }, node: node({ wasm: cosines(1) }) }), ["wasm", "node"]);
    expect(encoder.node.comparisons).toEqual({ wasm: cosines(1), webgpu: unavailable("no Node check compared with the current webgpu warm vectors") });
    expect(encoder.failures.map(({ phase: name }) => name)).toEqual(["node webgpu"]);
  });

  it("counts a comparison that could not be made as a failure, also in a sheet that had not", () => {
    const invalid = { comparable: false, reason: "vector q is not finite" };
    const encoder = full({ node: node({ wasm: cosines(1), webgpu: invalid }) }).results.encoder;
    const failure = { phase: "node webgpu", error: "no comparison with webgpu warm: vector q is not finite" };
    expect(phaseFailures(encoder)).toEqual([failure]);
    const unlisted = full();
    unlisted.results.encoder.node.comparisons.webgpu = invalid;
    expect(mergedEncoder(unlisted, constrainedRerun()).failures).toEqual([failure]);
  });
});

describe("agreement between phases", () => {
  const warm = (vector, weights = verified) => ({ warm: { run: { sanity: { queries: [{ id: "q", vector }], documents: [] } }, weights } });
  const agreement = (wasm, webgpu) => browserAgreement({ wasm, webgpu }, pinned).wasmWarmVsWebgpuWarm;

  it("compares two 768-wide vectors from verified phases", () => {
    expect(agreement(warm(syntheticVector()), warm(syntheticVector()))).toEqual([{ id: "q", cosine: expect.closeTo(1) }]);
  });

  it.each([
    ["a shorter second vector", warm(syntheticVector()), warm(syntheticVector(384)), "has 384 dimensions"],
    ["a longer second vector", warm(syntheticVector()), warm(syntheticVector(1024)), "has 1024 dimensions"],
    ["two equal vectors of another size", warm(syntheticVector(384)), warm(syntheticVector(384)), "has 384 dimensions"],
    ["a zero vector", warm(syntheticVector()), warm(Array(768).fill(0)), "is all zeros"],
    ["a NaN that a saved sheet holds as null", warm(syntheticVector()), warm(JSON.parse(JSON.stringify(Array(768).fill(Number.NaN)))), "is not finite"],
    ["unverified weights", warm(syntheticVector()), warm(syntheticVector(), { status: "unverified", reason: "no reading" }), "weights unverified: no reading"],
  ])("gives a reason and no cosine for %s", (_name, wasm, webgpu, reason) => {
    expect(agreement(wasm, webgpu)).toEqual({ comparable: false, reason: expect.stringContaining(reason) });
  });
});
