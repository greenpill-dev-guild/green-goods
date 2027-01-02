import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixturePath } from "./fake-browser.mjs";

// @direct-test-command ../run-g0.mjs
// Runs the real command, copied beside a synthetic browser driver, model library and system tools.
// It writes only inside its own temporary directory: the real g0/out may hold a measured sheet.
const rigDir = new URL("..", import.meta.url).pathname;
const fakeBrowser = new URL("./fake-browser.mjs", import.meta.url).href;
const PACKAGES = ["@earendil-works/pi-durable", "@earendil-works/chord", "@earendil-works/pi-ai", "@huggingface/transformers", "sigma", "graphology", "wxt", "onnxruntime-web", "onnxruntime-node"];

describe("the g0 command", () => {
  let root;
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  // The model library the Node check imports; `data` is the source of every vector it returns.
  const writeNodeEncoder = (data) =>
    write(
      "node_modules/@huggingface/transformers/index.js",
      `import { syntheticVector } from ${JSON.stringify(fakeBrowser)};
       export const env = {};
       export const pipeline = async () => async () => ({ dims: [1, 768] });
       export const layer_norm = () => ({ normalize: () => ({ data: ${data} }) });`,
    );
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "run-g0-"));
    for (const file of readdirSync(rigDir).filter((name) => name.endsWith(".mjs") && name !== "cdp.mjs")) cpSync(join(rigDir, file), join(root, "g0", file));
    write("package.json", '{ "type": "module" }');
    write("src/model/encoder-fixture.json", readFileSync(fixturePath, "utf8"));
    write(".output/chrome-mv3/manifest.json", '{ "manifest_version": 3, "name": "synthetic" }');
    for (const name of PACKAGES) {
      write(`node_modules/${name}/package.json`, JSON.stringify({ name, version: "1.0.0", type: "module", main: "index.js" }));
      write(`node_modules/${name}/index.js`, "");
    }
    writeNodeEncoder("syntheticVector()");
    for (const tool of ["brave", "git", "sw_vers"]) {
      write(`bin/${tool}`, "#!/bin/sh\necho synthetic\n");
      chmodSync(join(root, "bin", tool), 0o755);
    }
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const g0 = (scenario, ...args) => {
    write(
      "g0/cdp.mjs",
      `import { basename } from "node:path";
       import { fakeLaunch } from ${JSON.stringify(fakeBrowser)};
       const { launch } = fakeLaunch(${JSON.stringify(scenario)});
       export const BRAVE_BETA = ${JSON.stringify(join(root, "bin", "brave"))};
       export const launchBrowser = ({ userDataDir }) => launch(basename(userDataDir));
       export const waitForTarget = async () => ({ url: "chrome-extension://synthetic/worker.js", targetId: "worker" });`,
    );
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, "g0", "run-g0.mjs"), ...args], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}` },
    });
    return { status, output: stdout + stderr };
  };
  const readSheet = () => JSON.parse(readFileSync(join(root, "g0", "out", "observations.json"), "utf8"));

  it.each([
    [["--only", "encoder", "--encoder-phases", ""], "empty phase"],
    [["--only", "model", "--encoder-phases", "wasm"], "needs encoder in --only"],
  ])("stops before it launches anything: %j", (args, message) => {
    const { status, output } = g0({}, ...args);
    expect(status).toBe(1);
    expect(output).toContain(message);
    expect(output).not.toContain("preflight");
  });

  it("exits 0 when every phase passes, and merges a partial rerun that passes too", () => {
    const full = g0({}, "--only", "encoder");
    expect(full.output).toContain("failures: 0");
    expect(full.status).toBe(0);
    const { encoder } = readSheet().results;
    expect(encoder.node).toMatchObject({ weights: { status: "verified", sha256: encoder.pinned.weights.sha256 }, comparisons: { wasm: expect.any(Array), webgpu: expect.any(Array) } });
    const partial = g0({}, "--only", "encoder", "--encoder-phases", "constrained");
    expect(partial.status).toBe(0);
    expect(readSheet().results.encoder.reruns).toHaveLength(1);
  });

  it("exits 1 after a full run with a failed phase, and still writes the sheet that records it", () => {
    const { status, output } = g0({ weights: { "encoder-webgpu": "other bytes" } }, "--only", "encoder");
    expect(status).toBe(1);
    expect(output).toContain("failures: 4");
    const sheet = readSheet();
    expect(sheet.failures.map(({ step }) => step)).toEqual(["encoder webgpu cold", "encoder webgpu warm", "encoder webgpu offline", "encoder node webgpu"]);
    expect(sheet.results.encoder.backends.wasm.warm.error).toBeNull();
    expect(sheet.results.encoder.node.comparisons.webgpu).toMatchObject({ comparable: false });
  });

  it.each([
    ["NaN", "is not finite"],
    ["Infinity", "is not finite"],
    ["0", "is all zeros"],
  ])("exits 1 when the Node check returns 768 values of %s, and compares nothing with them", (value, reason) => {
    writeNodeEncoder(`new Float32Array(768).fill(${value})`);
    const { status, output } = g0({}, "--only", "encoder");
    expect(status).toBe(1);
    expect(output).toContain("failures: 1");
    const { failures, results } = readSheet();
    expect(failures).toEqual([{ step: "encoder node", error: expect.stringContaining(reason) }]);
    expect(results.encoder.node).toEqual({ error: failures[0].error });
    expect(results.encoder.agreement.wasmWarmVsWebgpuWarm[0].cosine).toBeCloseTo(1);
  });

  it("drops a Node comparison whose warm vectors a rerun replaced, until a Node check sees the new ones", () => {
    g0({}, "--only", "encoder");
    const before = readSheet().results.encoder;
    const moved = { offsets: { "encoder-webgpu": 2 } };
    const partial = g0(moved, "--only", "encoder", "--encoder-phases", "webgpu");
    expect(partial.status).toBe(0);
    expect(partial.output).toContain("merged sheet still lists encoder node webgpu");
    const between = readSheet();
    expect(between.failures.map(({ step }) => step)).toEqual(["encoder node webgpu"]);
    expect(between.results.encoder.node.comparisons).toEqual({ wasm: before.node.comparisons.wasm, webgpu: { comparable: false, reason: expect.stringContaining("replaced the webgpu warm vectors") } });
    expect(between.results.encoder.agreement.wasmWarmVsWebgpuWarm[0].cosine).toBe(0);

    expect(g0(moved, "--only", "encoder", "--encoder-phases", "webgpu,node").status).toBe(0);
    const after = readSheet();
    expect(after.failures).toEqual([]);
    expect(after.results.encoder.node.comparisons.wasm).toEqual(before.node.comparisons.wasm);
    expect(after.results.encoder.node.comparisons.webgpu[0].cosine).toBe(0);
  });

  it("exits 1 and leaves the sheet alone when a partial rerun used other weights", () => {
    g0({}, "--only", "encoder");
    const before = readSheet();
    const { status, output } = g0({ weights: { "encoder-wasm": "other bytes" } }, "--only", "encoder", "--encoder-phases", "constrained");
    expect(status).toBe(1);
    expect(output).toContain("NOT MERGED");
    expect(readSheet()).toEqual(before);
  });
});
