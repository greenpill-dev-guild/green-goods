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
  return [...failures, ...nodeFailures(result.node)];
}

// The Node check fails as a whole, or for each browser backend it has no cosines for. A comparison
// that could not be made is never a passed one.
function nodeFailures(node) {
  if (node?.error) return [{ phase: "node", error: node.error }];
  return Object.entries(node?.comparisons ?? {})
    .filter(([, found]) => !Array.isArray(found))
    .map(([device, found]) => ({ phase: failureLabel("node", device), error: `no comparison with ${device} warm: ${found?.reason ?? "no reason was recorded"}` }));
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

// When the sheet's current Node check ran: with the last rerun that included it, or with the full run.
const lastNodeRun = ({ startedAt, results }) => results.encoder.reruns?.findLast(({ phases }) => phases.includes("node"))?.startedAt ?? startedAt;

// A Node check covers only the backends of its own command. A comparison with a backend the rerun
// left alone still describes that backend's current warm vectors, so it stays, and `node.kept` names
// the earlier Node check it came from.
function keepNodeComparisons({ node, pinned }, previousNode, { staleWarm, measuredAt }) {
  if (!previousNode?.comparisons || comparisonGap(previousNode, pinned)) return;
  for (const [device, found] of Object.entries(previousNode.comparisons)) {
    if (staleWarm.has(device) || node.comparisons[device]) continue;
    node.comparisons[device] = found;
    node.kept = { ...node.kept, [device]: previousNode.kept?.[device] ?? { measuredAt, runtime: previousNode.runtime, nodeVersion: previousNode.nodeVersion } };
  }
}

// Merges a partial rerun (--encoder-phases) into the sheet of the last full run. The rerun replaces
// only its own phases. Each replaced value moves into a `<phase>Superseded` list together with the
// failures it caused, so the sheet's failures describe only the values it still presents. A Node
// comparison with replaced warm vectors goes the same way, whether or not the Node check ran. Returns
// `{ sheet }`, or `{ refusal }` with the reason; `previous` is never changed.
export function mergeEncoderRerun(previous, observations, { phases, sheetFile }) {
  const rerun = observations.results.encoder;
  if (!rerun || observations.failures.length > 0) return { refusal: "the partial rerun failed or did not run" };
  if (!previous?.results?.encoder) return { refusal: "there is no full encoder run to merge into" };
  const differences = environmentDifferences(previous, observations);
  if (differences.length > 0) return { refusal: `the rerun's environment does not match the sheet's (${differences.join("; ")})` };

  const sheet = structuredClone(previous);
  const merged = sheet.results.encoder;
  const takeFailures = (labels) => {
    const taken = (merged.failures ?? []).filter((failure) => labels.includes(failure.phase));
    merged.failures = (merged.failures ?? []).filter((failure) => !labels.includes(failure.phase));
    sheet.failures = (sheet.failures ?? []).filter((failure) => !labels.some((label) => failure.step === `encoder ${label}`));
    return taken;
  };
  // The history entry for a value that stops being current, or null when there was nothing.
  const retire = (value, labels) => {
    const failures = takeFailures(labels);
    return value === null && failures.length === 0 ? null : { value, failures, supersededBy: sheetFile, supersededAt: observations.startedAt };
  };
  const supersede = (target, key, labels) => {
    const record = retire(target[key] ?? null, labels);
    if (!record) return;
    target[`${key}Superseded`] = [...(target[`${key}Superseded`] ?? []), record];
    delete target[key];
  };

  const staleWarm = new Set();
  for (const [device, runs] of Object.entries(rerun.backends)) {
    const kept = merged.backends[device] ?? {};
    // Naming a backend reruns all of its phases, so nothing of its earlier run stays current, a
    // failure that stopped it included. `constrained` alone replaces only what it measured.
    const replaced = Object.keys(phases.has(device) ? kept : runs).filter((key) => key !== "environment" && !key.endsWith("Superseded"));
    for (const key of replaced) supersede(kept, key, [failureLabel(device, key)]);
    if (phases.has(device) || runs.warm) staleWarm.add(device);
    merged.backends[device] = { ...kept, ...runs };
  }
  if (rerun.hub !== undefined) {
    supersede(merged, "hub", ["hub"]);
    merged.hub = rerun.hub;
  }
  const previousNode = merged.node;
  if (rerun.node !== undefined) {
    supersede(merged, "node", ["node", ...Object.keys(previousNode?.comparisons ?? {}).map((device) => failureLabel("node", device))]);
    merged.node = { ...rerun.node, comparisons: { ...rerun.node.comparisons } };
    keepNodeComparisons(merged, previousNode, { staleWarm, measuredAt: lastNodeRun(previous) });
  }
  // A Node comparison belongs to the warm vectors it was computed from, and the sheet keeps no Node
  // vectors to compute it again. A backend whose current warm vectors no Node check has seen says so.
  for (const [device, { warm }] of merged.node?.comparisons ? Object.entries(merged.backends) : []) {
    const { node } = merged;
    const stale = staleWarm.has(device);
    if (rerun.node?.comparisons?.[device] || (!stale && (node.comparisons[device] || !warm || warm.error))) continue;
    const record = retire(node.comparisons[device] ?? null, [failureLabel("node", device)]);
    if (record) {
      const kept = node.kept?.[device];
      const history = (node.comparisonsSuperseded ??= {});
      history[device] = [...(history[device] ?? []), { ...record, ...(kept ? { kept } : {}) }];
      if (kept) delete node.kept[device];
    }
    const cause = stale ? `${sheetFile} replaced the ${device} warm vectors without a Node check` : `no Node check compared with the current ${device} warm vectors`;
    node.comparisons[device] = notComparable(`${cause}; rerun with --encoder-phases ${device},node`);
  }
  for (const failure of nodeFailures(merged.node)) {
    if (merged.failures?.some(({ phase }) => phase === failure.phase)) continue;
    merged.failures = [...(merged.failures ?? []), failure];
    sheet.failures = [...(sheet.failures ?? []), { step: `encoder ${failure.phase}`, error: failure.error }];
  }
  const unverified = unverifiedResults(merged);
  if (unverified.length > 0) return { refusal: `the merged sheet would hold results that are not comparable (${unverified.join("; ")})` };
  merged.agreement = browserAgreement(merged.backends, merged.pinned);
  const pages = Object.fromEntries(Object.entries(rerun.backends).map(([device, runs]) => [device, runs.environment]));
  merged.reruns = [...(merged.reruns ?? []), { phases: [...phases], startedAt: observations.startedAt, sheet: sheetFile, environment: { ...observations.environment, pages } }];
  return { sheet };
}
