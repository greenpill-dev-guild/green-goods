// The encoder's observation sheet: its failures, the browser-to-browser agreement, and the merge of
// a partial rerun into the sheet the last full run left.
import { isDeepStrictEqual } from "node:util";
import { comparisonGap, MEASURED_PHASES, vectorGap } from "./encoder-evidence.mjs";

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / Math.sqrt(na * nb);
}

const notComparable = (reason) => ({ comparable: false, reason });

// One cosine per vector of `first`, or `{ comparable: false, reason }` when any pair is missing or
// has the wrong shape. Nothing is computed over the dimensions two vectors happen to share.
function compareVectors(first, second) {
  if (first.length === 0) return notComparable("there are no vectors to compare");
  const pairs = first.map((item) => [item, second.find((candidate) => candidate.id === item.id)]);
  for (const [item, other] of pairs) {
    const gap = other ? (vectorGap(item.vector) ?? vectorGap(other.vector)) : "is missing from one side";
    if (gap) return notComparable(`vector ${item.id} ${gap}`);
  }
  return pairs.map(([item, other]) => ({ id: item.id, ...(item.kind ? { kind: item.kind } : {}), cosine: cosine(item.vector, other.vector) }));
}

const sanityVectors = (run) => [...(run?.sanity?.queries ?? []), ...(run?.sanity?.documents ?? [])];

// A list of vectors, such as the Node check's, against one browser phase's.
export function compareWithPhase(vectors, entry, pinned) {
  const gap = comparisonGap(entry, pinned);
  return gap ? notComparable(gap) : compareVectors(vectors, sanityVectors(entry.run));
}

// Cosines between the browser's own sanity vectors: the two backends' warm runs, and each backend's
// cold run against its warm run. Null when a phase did not run; not comparable unless both passed
// on the pinned weights.
export function browserAgreement(backends, pinned) {
  const compare = (first, second) => {
    if (!first?.run || !second?.run) return null;
    const gap = comparisonGap(first, pinned);
    return gap ? notComparable(gap) : compareWithPhase(sanityVectors(first.run), second, pinned);
  };
  const { wasm, webgpu } = backends;
  return {
    wasmWarmVsWebgpuWarm: compare(wasm?.warm, webgpu?.warm),
    wasmColdVsWarm: compare(wasm?.cold, wasm?.warm),
    webgpuColdVsWarm: compare(webgpu?.cold, webgpu?.warm),
  };
}

// The name a failure is filed under for one key of a backend's record.
const failureLabel = (device, key) => (key === "error" ? device : `${device} ${key}`);

// Every phase error in the result, so the run's failure count includes them.
export function phaseFailures(result) {
  const failures = [];
  for (const [device, runs] of Object.entries(result.backends)) {
    if (runs.error) failures.push({ phase: device, error: runs.error });
    for (const [key, entry] of Object.entries(runs)) if (entry?.error) failures.push({ phase: failureLabel(device, key), error: entry.error });
  }
  if (result.node?.error) failures.push({ phase: "node", error: result.node.error });
  return failures;
}

const HOST_FIELDS = ["brave", "braveExecutable", "headless", "flags", "macOS", "darwin", "cpu", "cores", "totalMemoryBytes", "node"];
const PAGE_FIELDS = ["userAgent", "hardwareConcurrency", "deviceMemory", "crossOriginIsolated", "webgpu"];

const hasPhases = (runs) => Object.keys(runs ?? {}).some((key) => key !== "environment" && key !== "error");

// Every way the rerun's browser, packages, hardware, model or fixture differ from the sheet's. A
// value either side did not record counts as a difference: nothing shows that it matched.
function environmentDifferences(previous, observations) {
  const differences = [];
  const compare = (name, before, after) => {
    const known = before !== undefined && after !== undefined;
    if (known && isDeepStrictEqual(before, after)) return;
    const show = (value) => (value === undefined ? "not recorded" : JSON.stringify(value));
    differences.push(`${name}: ${show(before)} in the sheet, ${show(after)} in the rerun`);
  };
  const before = previous.environment ?? {};
  const after = observations.environment ?? {};
  for (const field of HOST_FIELDS) compare(field, before[field], after[field]);
  // A package whose version could not be read is null, which is as unknown as a missing one.
  const packages = new Set([...Object.keys(before.packages ?? {}), ...Object.keys(after.packages ?? {})]);
  if (packages.size === 0) compare("packages", undefined, undefined);
  for (const name of packages) compare(`package ${name}`, before.packages?.[name] ?? undefined, after.packages?.[name] ?? undefined);

  const encoderBefore = previous.results.encoder;
  const encoderAfter = observations.results.encoder;
  for (const [device, runs] of Object.entries(encoderAfter.backends)) {
    const kept = encoderBefore.backends[device];
    // A backend that never got as far as a phase left nothing the rerun could be mixed with.
    if (!kept?.environment && !hasPhases(kept)) continue;
    for (const field of PAGE_FIELDS) compare(`${device} page ${field}`, kept.environment?.[field], runs.environment?.[field]);
  }
  if (Object.keys(encoderAfter.backends).length > 0) compare("pinned model", encoderBefore.pinned, encoderAfter.pinned);
  compare("fixture", encoderBefore.fixture?.sha256, encoderAfter.fixture?.sha256);
  return differences;
}

// Every phase a sheet presents as a result without verified weights. A failed phase is not one: the
// sheet already lists it as a failure.
function unverifiedResults({ backends, node, pinned }) {
  const phases = Object.entries(backends).flatMap(([device, runs]) => MEASURED_PHASES.map((name) => [failureLabel(device, name), runs[name]]));
  return [...phases, ["node", node]].flatMap(([label, entry]) => {
    const gap = entry && !entry.error ? comparisonGap(entry, pinned) : null;
    return gap ? [`${label}: ${gap}`] : [];
  });
}

// Merges a partial rerun (--encoder-phases) into the sheet of the last full run. The rerun replaces
// only its own phases. Each replaced value moves into a `<phase>Superseded` list together with the
// failures it caused, so the sheet's failures describe only the values it still presents. Returns
// `{ sheet }`, or `{ refusal }` with the reason; `previous` is never changed.
export function mergeEncoderRerun(previous, observations, { phases, sheetFile }) {
  const rerun = observations.results.encoder;
  if (!rerun || observations.failures.length > 0) return { refusal: "the partial rerun failed or did not run" };
  if (!previous?.results?.encoder) return { refusal: "there is no full encoder run to merge into" };
  const differences = environmentDifferences(previous, observations);
  if (differences.length > 0) return { refusal: `the rerun's environment does not match the sheet's (${differences.join("; ")})` };

  const sheet = structuredClone(previous);
  const merged = sheet.results.encoder;
  const takeFailures = (label) => {
    const taken = (merged.failures ?? []).filter((failure) => failure.phase === label);
    merged.failures = (merged.failures ?? []).filter((failure) => failure.phase !== label);
    sheet.failures = (sheet.failures ?? []).filter((failure) => failure.step !== `encoder ${label}`);
    return taken;
  };
  const supersede = (target, key, label) => {
    const failures = takeFailures(label);
    const value = target[key] ?? null;
    if (value === null && failures.length === 0) return;
    const record = { value, failures, supersededBy: sheetFile, supersededAt: observations.startedAt };
    target[`${key}Superseded`] = [...(target[`${key}Superseded`] ?? []), record];
    delete target[key];
  };

  for (const [device, runs] of Object.entries(rerun.backends)) {
    const kept = merged.backends[device] ?? {};
    // Naming a backend reruns all of its phases, so nothing of its earlier run stays current, a
    // failure that stopped it included. `constrained` alone replaces only what it measured.
    const replaced = Object.keys(phases.has(device) ? kept : runs).filter((key) => key !== "environment" && !key.endsWith("Superseded"));
    for (const key of replaced) supersede(kept, key, failureLabel(device, key));
    merged.backends[device] = { ...kept, ...runs };
  }
  for (const key of ["hub", "node"]) {
    if (rerun[key] === undefined) continue;
    supersede(merged, key, key);
    merged[key] = rerun[key];
  }
  const unverified = unverifiedResults(merged);
  if (unverified.length > 0) return { refusal: `the merged sheet would hold results that are not comparable (${unverified.join("; ")})` };
  merged.agreement = browserAgreement(merged.backends, merged.pinned);
  const pages = Object.fromEntries(Object.entries(rerun.backends).map(([device, runs]) => [device, runs.environment]));
  merged.reruns = [...(merged.reruns ?? []), { phases: [...phases], startedAt: observations.startedAt, sheet: sheetFile, environment: { ...observations.environment, pages } }];
  return { sheet };
}
