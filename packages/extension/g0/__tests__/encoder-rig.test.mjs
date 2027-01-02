import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseEncoderPhases } from "../encoder-phases.mjs";
import { runEncoder } from "../encoder-rig.mjs";
import { mergeEncoderRerun } from "../encoder-sheet.mjs";
import { EMBEDDING_DIMENSIONS } from "../encoder-evidence.mjs";
import { ENCODER_DIMENSIONS } from "../../src/model/encoder-model";
import { fakeLaunch, fixturePath, REVISION, syntheticRun } from "./fake-browser.mjs";

describe("--encoder-phases", () => {
  it("runs everything only when the flag is absent", () => {
    expect(parseEncoderPhases(["--only", "encoder"])).toBeNull();
    expect(parseEncoderPhases(["--encoder-phases", "wasm,node"])).toEqual(new Set(["wasm", "node"]));
    expect(parseEncoderPhases(["--encoder-phases=constrained"])).toEqual(new Set(["constrained"]));
  });

  it.each([
    [["--encoder-phases"], "has no value"],
    [["--encoder-phases", "--headed"], "has no value"],
    [["--encoder-phases", ""], "empty phase"],
    [["--encoder-phases="], "empty phase"],
    [["--encoder-phases", "wasm,,node"], "empty phase"],
    [["--encoder-phases", "warm"], "does not know warm"],
    [["--encoder-phases", "wasm,WebGPU"], "does not know WebGPU"],
    [["--encoder-phases", "wasm", "--encoder-phases", "node"], "given 2 times"],
  ])("rejects %j", (argv, message) => {
    expect(() => parseEncoderPhases(argv)).toThrow(message);
  });

  it.each([
    [["--only", "encoder", "--encoder-phases", ""], "empty phase"],
    [["--only", "model", "--encoder-phases", "wasm"], "needs encoder in --only"],
  ])("stops the real command before it launches anything: %j", (args, message) => {
    const rig = new URL("../run-g0.mjs", import.meta.url).pathname;
    let failure = null;
    try {
      execFileSync(process.execPath, [rig, ...args], { encoding: "utf8", stdio: "pipe" });
    } catch (error) {
      failure = error;
    }
    expect(failure?.status).toBe(1);
    expect(failure.stderr).toContain(message);
    expect(failure.stdout).not.toContain("preflight");
  });
});

describe("the encoder item against a synthetic browser", () => {
  let outDir;
  beforeEach(() => {
    outDir = mkdtempSync(join(tmpdir(), "encoder-rig-"));
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterEach(() => {
    rmSync(outDir, { recursive: true, force: true });
    delete globalThis.__encoder;
    vi.restoreAllMocks();
  });
  const run = (phases, browser) => runEncoder({ launch: browser.launch, outDir, log: () => undefined, fixturePath, phases: new Set(phases) });

  it("keeps package files, browser egress and inference as separate claims", async () => {
    const result = await run(["wasm"], fakeLaunch());
    expect(result.failures).toEqual([]);
    const { cold, offline } = result.backends.wasm;
    expect(offline.evidence).toEqual({
      packaging: { requests: 1, files: ["chrome-extension://<id>/ort/ort-wasm-simd-threaded.wasm"] },
      egress: {
        page: { status: "none attempted by the page or its workers", attempted: 0, controlsHeld: true },
        browserWide: { status: "none intercepted; requests from outside the page are not proven absent", attempted: 0, controlsHeld: true },
      },
      inference: { completed: true, gap: null },
    });
    // No positive control ran online, so zero requests there is not evidence of no egress.
    expect(cold.evidence.egress.page.status).toMatch(/^not proven/);
    expect(cold.evidence.egress.browserWide).toMatchObject({ status: expect.stringMatching(/^not observed/), attempted: null });
  });

  it.each([
    ["during the run", { run: ({ background }, options) => (background("https://updates.example/ping"), syntheticRun(options)) }],
    [
      "while the positive controls run",
      {
        probePageFetch: ({ request, background }, url) => {
          request(url);
          background("https://updates.example/ping");
          return { ok: false, detail: "blocked" };
        },
      },
    ],
  ])("fails the offline phase on a request only browser-wide interception recorded %s", async (_when, page) => {
    const { offline } = (await run(["webgpu"], fakeLaunch({ page }))).backends.webgpu;
    expect(offline.error).toBe("browser-wide interception recorded 1 network requests that the page's meter did not");
    expect(offline.evidence.egress.page).toMatchObject({ attempted: 0, controlsHeld: true });
    expect(offline.evidence.egress.browserWide).toMatchObject({ status: "attempted", attempted: 1 });
  });

  it("does not read a refused interception as browser-wide silence", async () => {
    const { offline } = (await run(["webgpu"], fakeLaunch({ interception: false }))).backends.webgpu;
    expect(offline.error).toContain("offline browser-wide egress is not observed: browser-level Fetch.enable failed: synthetic refusal");
    expect(offline.evidence.egress.browserWide.attempted).toBeNull();
  });

  it("loads no model on either backend when the hub check fails", async () => {
    const browser = fakeLaunch({
      page: {
        hubMetadata: () => {
          throw new Error("hub metadata: commit sha is main's");
        },
      },
    });
    const result = await run(["wasm", "webgpu"], browser);
    expect(result.failures.map(({ phase }) => phase)).toEqual(["wasm", "webgpu"]);
    expect(result.failures[0].error).toContain("no model was loaded: hub metadata: commit sha is main's");
    expect(browser.calls.filter((call) => call.endsWith(" run"))).toEqual([]);
  });

  it("fails a phase that asks for a mutable revision", async () => {
    const page = {
      run: ({ request }, options) => {
        request("https://huggingface.co/nomic-ai/nomic-embed-text-v1.5/resolve/main/config.json");
        return { device: options.device, passes: [] };
      },
    };
    const result = await run(["webgpu"], fakeLaunch({ page }));
    expect(result.backends.webgpu.cold.error).toContain("outside the pinned revision");
  });

  it("does not run the constrained phase on a cache of another revision", async () => {
    const browser = fakeLaunch({ cachedRevision: "main" });
    const result = await run(["constrained"], browser);
    expect(result.failures).toEqual([{ phase: "wasm constrained", error: `cached revision main is not the pinned ${REVISION}` }]);
    expect(browser.calls).not.toContain("encoder-wasm run");
  });

  it("verifies each backend's own cached bytes and compares none that are not the pinned ones", async () => {
    const good = await run(["wasm", "webgpu"], fakeLaunch());
    expect(good.failures).toEqual([]);
    expect(good.backends.webgpu.warm.weights).toMatchObject({ status: "verified", revision: REVISION, sha256: good.pinned.weights.sha256 });
    expect(good.agreement.wasmWarmVsWebgpuWarm[0].cosine).toBeCloseTo(1);

    // The same pinned URL, other bytes, and only on the second backend.
    const bad = await run(["wasm", "webgpu"], fakeLaunch({ weights: { "encoder-webgpu": "other bytes" } }));
    expect(bad.failures.map(({ phase }) => phase)).toEqual(["webgpu cold", "webgpu warm", "webgpu offline"]);
    expect(bad.backends.webgpu.warm.weights).toEqual({ status: "unverified", reason: expect.stringContaining("not the pinned") });
    expect(bad.agreement.wasmWarmVsWebgpuWarm).toEqual({ comparable: false, reason: expect.stringContaining("weights unverified") });
    expect(bad.agreement.wasmColdVsWarm[0].cosine).toBeCloseTo(1);
  });

  it("does not run a partial phase on other bytes cached under the pinned URL", async () => {
    const browser = fakeLaunch({ weights: { "encoder-wasm": "other bytes" } });
    const { constrained } = (await run(["constrained"], browser)).backends.wasm;
    expect(constrained).toMatchObject({ error: expect.stringContaining("cached onnx/model_quantized.onnx has sha256"), weights: { status: "unverified" } });
    expect(browser.calls).not.toContain("encoder-wasm run");
  });

  it.each([
    ["changed", (entry) => [{ ...entry, sha256: "changed" }]],
    ["could not be read", () => { throw new Error("the page closed"); }],
  ])("leaves a partial phase unverified when the cached weights %s after it", async (_name, second) => {
    const pinned = (await run(["constrained"], fakeLaunch())).backends.wasm.cacheBefore.entries[0];
    let reads = 0;
    const page = { cacheEntries: () => ((reads += 1) === 1 ? [pinned] : second(pinned)) };
    const { constrained } = (await run(["constrained"], fakeLaunch({ page }))).backends.wasm;
    expect(constrained.run).not.toBeNull();
    expect(constrained.weights.status).toBe("unverified");
    expect(constrained.error).toMatch(/^weights unverified/);
  });

  it("fails a phase whose embeddings are not 768 wide and computes no cosine from it", async () => {
    expect(EMBEDDING_DIMENSIONS).toBe(ENCODER_DIMENSIONS);
    const narrow = { run: ({ profile }, options) => syntheticRun(options, { dimensions: profile === "encoder-webgpu" ? 384 : 768 }) };
    const result = await run(["wasm", "webgpu"], fakeLaunch({ page: narrow }));
    expect(result.backends.wasm.warm.error).toBeNull();
    expect(result.backends.webgpu.warm.error).toContain("a pass produced vectors of 384 dimensions, not 768");
    expect(result.agreement.wasmWarmVsWebgpuWarm).toMatchObject({ comparable: false });
    // Equal to each other is not enough: both of these are 384 wide.
    expect(result.agreement.webgpuColdVsWarm).toMatchObject({ comparable: false });
  });

  it.each([
    ["one text outside the sanity sample", (output) => output.passes[0].dimensions.push(767), "768 and 767 dimensions"],
    ["an unrecorded width", (output) => delete output.passes[0].dimensions, "unrecorded dimensions"],
    ["one sanity vector", (output) => output.sanity.documents[0].vector.pop(), "has 767 dimensions, not 768"],
  ])("fails a phase on %s of the wrong shape", async (_name, damage, message) => {
    const page = {
      run: (_context, options) => {
        const output = syntheticRun(options);
        damage(output);
        return output;
      },
    };
    expect((await run(["constrained"], fakeLaunch({ page }))).backends.wasm.constrained.error).toContain(message);
  });

  it("fails the offline phase on an attempted request, a missed control or an incomplete inference", async () => {
    const offlineError = async (page) => (await run(["webgpu"], fakeLaunch({ page }))).backends.webgpu.offline.error;
    const silent = () => ({ ok: false, detail: "failed without being seen" });
    expect(await offlineError({ probeWorkerFetch: silent })).toContain("a positive control was missed");
    expect(await offlineError({ run: () => ({ load: { loadMs: 1 }, passes: [], sanity: { queries: [], documents: [] } }) })).toContain("inference did not complete: 0 of 1 passes");
    const leaky = ({ request }, options) => {
      request("https://huggingface.co/api/whoami");
      return syntheticRun(options);
    };
    expect(await offlineError({ run: leaky })).toBe("the offline run attempted 1 network requests");
  });

  it("refuses exported weights whose digest is not the pinned one", async () => {
    const result = await run(["wasm"], fakeLaunch({ page: { readCached: () => ({ base64: Buffer.from("other bytes").toString("base64") }) } }));
    expect(result.failures).toEqual([{ phase: "wasm", error: expect.stringContaining("not the pinned") }]);
  });

  it("merges a constrained rerun into the full run it was made beside", async () => {
    const environment = { brave: "1", braveExecutable: "b", headless: true, flags: [], macOS: "1", darwin: "1", cpu: "c", cores: 1, totalMemoryBytes: 1, node: "v1", packages: { wxt: "1" } };
    const observe = async (phases) => {
      const encoder = await run(phases, fakeLaunch());
      return JSON.parse(JSON.stringify({ startedAt: "t", environment, results: { encoder }, failures: [] }));
    };
    const full = await observe(["wasm", "webgpu"]);
    const rerun = await observe(["constrained"]);
    const { sheet, refusal } = mergeEncoderRerun(full, rerun, { phases: new Set(["constrained"]), sheetFile: "rerun.json" });
    expect(refusal).toBeUndefined();
    expect(sheet.results.encoder.backends.wasm.constrained).toEqual(rerun.results.encoder.backends.wasm.constrained);
    expect(sheet.results.encoder.backends.wasm.warm).toEqual(full.results.encoder.backends.wasm.warm);
  });
});
