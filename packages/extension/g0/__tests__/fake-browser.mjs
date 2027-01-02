// A deterministic stand-in for the launched browser. It answers the DevTools calls the rig makes and
// runs the rig's page functions in this process against a synthetic `__encoder`. Nothing is
// downloaded and no model runs: it proves what the rig does with an outcome, never the outcome.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const fixturePath = new URL("../../src/model/encoder-fixture.json", import.meta.url).pathname;
const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));

const MODEL_ID = "nomic-ai/nomic-embed-text-v1.5";
export const REVISION = "e9b6763023c676ca8431644204f50c2b100d9aab";
const WEIGHTS = "synthetic weights, not a model";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const pageEnvironment = { userAgent: "Synthetic/1", hardwareConcurrency: 8, deviceMemory: 16, crossOriginIsolated: true, webgpu: { vendor: "synthetic" } };

// A unit vector. Two with a different `offset` of 2 or more are orthogonal.
export const syntheticVector = (dimensions = 768, offset = 0) => Array.from({ length: dimensions }, (_, index) => [0.6, 0.8][index - offset] ?? 0);

export function syntheticRun({ device, passes }, { dimensions = 768, offset = 0 } = {}) {
  const ranking = { top1: 1, top3: 1, positions: [1] };
  const vectors = (ids) => ids.map((id) => ({ id, vector: syntheticVector(dimensions, offset) }));
  return {
    device,
    load: { loadMs: 1 },
    passes: Array.from({ length: passes }, () => ({
      totalRankMs: 1,
      requirement: { count: fixture.requirements.length },
      section: { count: fixture.sections.length },
      dimensions: [dimensions],
      keyword: ranking,
      encoder: ranking,
      combined: ranking,
    })),
    sanity: { queries: vectors(fixture.sanitySample.queries), documents: vectors(fixture.sanitySample.documents) },
  };
}

// `page` overrides any `__encoder` member. Its functions receive `request`, which reports a network
// request to the page meter and the browser-wide one as a real browser would, and `background`,
// which only the browser-wide one can see. `weights` gives a profile other cached bytes under the
// pinned URL, `offsets` gives its runs other vectors, and `interception: false` refuses the
// browser-wide meter.
export function fakeLaunch({ page = {}, cachedRevision = REVISION, weights = {}, offsets = {}, interception = true } = {}) {
  const calls = [];
  const launch = async (profile) => {
    let listeners = [];
    let intercepting = false;
    let id = 0;
    const bytes = Buffer.from(weights[profile] ?? WEIGHTS);
    const emit = (message) => listeners.forEach((listener) => listener(message));
    const background = (url) => {
      id += 1;
      if (intercepting) emit({ method: "Fetch.requestPaused", params: { requestId: String(id), request: { url }, resourceType: "Fetch" } });
    };
    const request = (url) => {
      emit({ method: "Network.requestWillBeSent", sessionId: "page", params: { requestId: `page-${id}`, request: { url } } });
      background(url);
    };
    const context = { request, background, profile };
    const probe = (url) => {
      request(url);
      return { ok: false, detail: "net::ERR_INTERNET_DISCONNECTED" };
    };
    const url = `https://huggingface.co/${MODEL_ID}/resolve/${cachedRevision}/onnx/model_quantized.onnx`;
    const encoder = {
      model: { id: MODEL_ID, revision: REVISION, dtype: "q8", weights: { file: "onnx/model_quantized.onnx", sha256: sha256(WEIGHTS) } },
      environment: () => pageEnvironment,
      hubMetadata: () => ({ id: MODEL_ID, sha: REVISION }),
      cacheEntries: () => [{ url, bytes: bytes.length, sha256: sha256(bytes), headers: {} }],
      readCached: () => ({ size: bytes.length, base64: bytes.toString("base64") }),
      busy: () => ({ iterations: 100 }),
      run: (options) => {
        request("chrome-extension://synthetic/ort/ort-wasm-simd-threaded.wasm");
        return syntheticRun(options, { offset: offsets[profile] });
      },
      probeWorkerFetch: probe,
      probePageFetch: probe,
      ...Object.fromEntries(Object.entries(page).map(([name, member]) => [name, (...args) => member(context, ...args)])),
    };
    let throttled = false;
    const cdp = {
      on(listener) {
        listeners.push(listener);
        return () => {
          listeners = listeners.filter((item) => item !== listener);
        };
      },
      async send(method, params) {
        if (method === "Fetch.enable") {
          if (!interception) throw new Error("synthetic refusal");
          intercepting = true;
        }
        if (method === "Fetch.disable") intercepting = false;
        if (method === "Emulation.setCPUThrottlingRate") throttled = params.rate > 1;
        return { targetId: "target" };
      },
      attach: async () => "page",
      evaluate: async () => true,
      logs: () => [],
      closeTarget: async () => undefined,
      async callFunction(_session, fn, args) {
        const source = String(fn);
        calls.push(`${profile} ${source.match(/__encoder\.(\w+)/)?.[1]}`);
        globalThis.__encoder = encoder;
        if (source.includes(".busy(") && throttled) return { iterations: 25 };
        return fn(...args);
      },
    };
    return { cdp, extensionId: "synthetic", userDataDir: "/synthetic/no-such-profile", kill: async () => undefined };
  };
  return { launch, calls };
}
