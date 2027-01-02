// What one encoder run proves, kept as three separate claims: the files the extension package had to
// load, the requests that left (or tried to leave) the browser, and whether inference really ran.
// A page script loaded from the package is not egress, and a run with no egress is not inference.
// The weights a phase ran on are recorded beside them: without those its numbers compare with nothing.

// The full embedding size of nomic-embed-text-v1.5. A shorter or longer vector is another output.
export const EMBEDDING_DIMENSIONS = 768;
// The keys of a backend's record that hold a measurement.
export const MEASURED_PHASES = ["cold", "warm", "offline", "constrained"];

const EGRESS = /^(https?|wss?):/i;
const PACKAGE = /^chrome-extension:/i;
const IN_PAGE = /^(blob|data|about):/i;

export function classifyRequest(url) {
  if (EGRESS.test(url)) return "egress";
  if (PACKAGE.test(url)) return "package";
  if (IN_PAGE.test(url)) return "in-page";
  return "other";
}

// Model file requests that name any revision but the pinned one, such as `resolve/main`.
export function unpinnedModelRequests(urls, modelId, revision) {
  return urls.filter((url) => {
    const [, rest] = url.split(`/${modelId}/resolve/`);
    return rest !== undefined && rest.split("/")[0] !== revision;
  });
}

// Why a vector cannot be compared with another, or null when it can.
export function vectorGap(vector) {
  if (vector?.length !== EMBEDDING_DIMENSIONS) return `has ${vector?.length ?? 0} dimensions, not ${EMBEDDING_DIMENSIONS}`;
  if (!vector.every(Number.isFinite)) return "is not finite";
  return vector.some((value) => value !== 0) ? null : "is all zeros";
}

// Why the run's own output does not show a complete inference, or null when it does.
function inferenceGap(run, passes, fixture) {
  if (!run) return "the run returned nothing";
  if (run.passes?.length !== passes) return `${run.passes?.length ?? 0} of ${passes} passes finished`;
  const { requirements, sections, sanitySample } = fixture;
  if (run.passes.some((pass) => pass.requirement?.count !== requirements.length || pass.section?.count !== sections.length)) {
    return `a pass did not embed all ${requirements.length} requirements and ${sections.length} sections`;
  }
  // The page reports each distinct length among all of a pass's vectors, not only the sanity sample's.
  const wrongShape = run.passes.find(({ dimensions }) => dimensions?.length !== 1 || dimensions[0] !== EMBEDDING_DIMENSIONS);
  if (wrongShape) return `a pass produced vectors of ${wrongShape.dimensions?.join(" and ") || "unrecorded"} dimensions, not ${EMBEDDING_DIMENSIONS}`;
  const vectors = [...(run.sanity?.queries ?? []), ...(run.sanity?.documents ?? [])];
  for (const id of [...sanitySample.queries, ...sanitySample.documents]) {
    const item = vectors.find((candidate) => candidate.id === id);
    const gap = item ? vectorGap(item.vector) : "is missing";
    if (gap) return `sanity vector ${id} ${gap}`;
  }
  return null;
}

// Splits what one meter recorded in an offline phase into the rig's two deliberate requests, made
// after the run ended, and everything else. Only the rest counts as attempted.
function splitControls(urls, runEnd, controlUrl) {
  const isControl = (url, index) => runEnd !== undefined && index >= runEnd && url === controlUrl;
  return { attempted: urls.filter((url, index) => !isControl(url, index)), controlsSeen: urls.filter(isControl).length };
}

// What both meters saw in an offline phase. `controls` is null when the run failed before the
// deliberate requests were made; whatever was recorded until then still counts as attempted.
export function offlineRequests({ network, interception, controls }) {
  const { paused, enabled, detail } = interception;
  const intercepted = paused.map((request) => request.url).filter((url) => classifyRequest(url) === "egress");
  return {
    page: splitControls(network.networkRequests.map((request) => request.url), controls?.runEnd.page, controls?.url),
    browserWide: splitControls(intercepted, controls?.runEnd.browserWide, controls?.url),
    controls,
    interception: { enabled, detail, paused },
  };
}

// The page's meter listens to the page and its workers, and the controls come from both, so a zero
// there is an observation. Interception is asked to cover the whole browser, but no control comes
// from outside the page: its zero never shows that the browser itself made no request.
function egressEvidence(network, offline) {
  if (!offline) {
    const attempted = network.networkRequests.length;
    return {
      page: { status: attempted > 0 ? "attempted" : "not proven: no positive control ran in this phase", attempted, controlsHeld: null },
      browserWide: { status: "not observed: interception runs only in the offline phase", attempted: null, controlsHeld: null },
    };
  }
  const { page, browserWide, controls, interception } = offline;
  const claim = (meter, none) => {
    const controlsHeld = controls ? !controls.worker.ok && !controls.page.ok && meter.controlsSeen >= 2 : null;
    let status = none;
    if (meter.attempted.length > 0) status = "attempted";
    else if (controlsHeld === null) status = "not proven: no positive control ran in this phase";
    else if (!controlsHeld) status = "not proven: a positive control was missed or was not blocked";
    return { status, attempted: meter.attempted.length, controlsHeld };
  };
  return {
    page: claim(page, "none attempted by the page or its workers"),
    browserWide: interception.enabled
      ? claim(browserWide, "none intercepted; requests from outside the page are not proven absent")
      : { status: `not observed: ${interception.detail}`, attempted: null, controlsHeld: false },
  };
}

export function runEvidence({ run, passes, fixture, network, offline }) {
  const gap = inferenceGap(run, passes, fixture);
  return {
    packaging: { requests: network.packageRequests.length, files: [...new Set(network.packageRequests)] },
    egress: egressEvidence(network, offline),
    inference: { completed: gap === null, gap },
  };
}

// The evidence a phase must have to count as passed, as an error message or null.
export function evidenceError({ inference, egress }, { goOffline }) {
  if (!inference.completed) return `inference did not complete: ${inference.gap}`;
  if (!goOffline) return null;
  const { page, browserWide } = egress;
  if (page.attempted > 0) return `the offline run attempted ${page.attempted} network requests`;
  if (browserWide.attempted > 0) return `browser-wide interception recorded ${browserWide.attempted} network requests that the page's meter did not`;
  if (!page.controlsHeld) return `offline page egress is ${page.status}`;
  return browserWide.controlsHeld ? null : `offline browser-wide egress is ${browserWide.status}`;
}

// Why one reading of a profile's model cache does not show the pinned weights, or null when it does.
// The digests are of the cached bytes; a URL that names the pinned revision proves nothing about them.
export function cacheGap({ entries, revisions }, pinned) {
  const { revision, weights } = pinned ?? {};
  if (!revision || !weights?.sha256) return "the page named no pinned weights";
  if (entries.length === 0) return "no cached model files";
  if (revisions.length !== 1 || revisions[0] !== revision) return `cached revision ${revisions.join(", ")} is not the pinned ${revision}`;
  const copies = entries.filter((entry) => entry.url.endsWith(`/resolve/${revision}/${weights.file}`));
  if (copies.length === 0) return `${weights.file} is not cached`;
  const wrong = copies.find((entry) => entry.sha256 !== weights.sha256);
  return wrong ? `cached ${weights.file} has sha256 ${wrong.sha256 ?? "(not computed)"}, not the pinned ${weights.sha256}` : null;
}

// Marks every phase of one backend with the weights it ran on. `gaps` holds one `cacheGap` result
// per reading: the phases are verified only when a reading on each side of them found the pinned
// bytes. An unverified phase fails, whatever it measured.
export function recordWeights(runs, gaps, pinned) {
  const gap = gaps.find((item) => item !== null) ?? (gaps.length < 2 ? "the cached weights were not read both before and after the phases that used them" : null);
  for (const name of MEASURED_PHASES) {
    const entry = runs[name];
    if (!entry) continue;
    entry.weights = gap ? { status: "unverified", reason: gap } : { status: "verified", revision: pinned.revision, ...pinned.weights };
    if (gap) entry.error ??= `weights unverified: ${gap}`;
  }
}

// Why a phase's result cannot be compared with another's, or null when it can. Sheets made before
// the digests were read carry no `weights`, which is as unverified as a wrong digest.
export function comparisonGap(entry, pinned) {
  if (entry.error) return `the phase failed: ${entry.error}`;
  const expected = pinned?.weights?.sha256;
  if (expected && entry.weights?.status === "verified" && entry.weights.sha256 === expected) return null;
  return `weights unverified: ${entry.weights?.reason ?? "no digest of the pinned weights was recorded"}`;
}
