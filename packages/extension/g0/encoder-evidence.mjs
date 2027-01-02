// What one encoder run proves, kept as three separate claims: the files the extension package had to
// load, the requests that left (or tried to leave) the browser, and whether inference really ran.
// A page script loaded from the package is not egress, and a run with no egress is not inference.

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

// Why the run's own output does not show a complete inference, or null when it does.
function inferenceGap(run, passes, fixture) {
  if (!run) return "the run returned nothing";
  if (run.passes?.length !== passes) return `${run.passes?.length ?? 0} of ${passes} passes finished`;
  const { requirements, sections, sanitySample } = fixture;
  if (run.passes.some((pass) => pass.requirement?.count !== requirements.length || pass.section?.count !== sections.length)) {
    return `a pass did not embed all ${requirements.length} requirements and ${sections.length} sections`;
  }
  const vectors = [...(run.sanity?.queries ?? []), ...(run.sanity?.documents ?? [])];
  const expected = [...sanitySample.queries, ...sanitySample.documents];
  if (expected.some((id) => !vectors.some((item) => item.id === id))) return "a sanity vector is missing";
  const usable = ({ vector }) => vector.length > 0 && vector.every(Number.isFinite) && vector.some((value) => value !== 0);
  return vectors.every(usable) ? null : "a sanity vector is empty, zero or not finite";
}

// The offline run's deliberate requests must fail and be seen by both meters. Without that, zero
// recorded requests could just mean a meter that was not listening.
function controlsHeld(control) {
  return !control.worker.ok && !control.page.ok && control.networkRequestsSeenByMeter >= 2 && control.browserInterceptedRequests >= 2;
}

export function runEvidence({ run, passes, fixture, network, probes }) {
  const attempted = probes ? probes.duringRun.networkRequests : network.networkRequests.length;
  const browserWide = probes ? probes.duringRun.browserInterceptedEgress : null;
  const controls = probes ? controlsHeld(probes.control) : null;
  let status = "not proven: no positive control ran in this phase";
  if (attempted > 0) status = "attempted";
  else if (controls === false) status = "not proven: a positive control was missed or was not blocked";
  else if (browserWide > 0) status = "none from the page; the browser itself attempted requests";
  else if (controls) status = "none attempted";
  const gap = inferenceGap(run, passes, fixture);
  return {
    packaging: { requests: network.packageRequests.length, files: [...new Set(network.packageRequests)] },
    egress: { status, attempted, browserWide, controlsHeld: controls },
    inference: { completed: gap === null, gap },
  };
}

// The evidence a phase must have to count as passed, as an error message or null.
export function evidenceError(evidence, { goOffline }) {
  if (!evidence.inference.completed) return `inference did not complete: ${evidence.inference.gap}`;
  if (!goOffline) return null;
  if (evidence.egress.attempted > 0) return `the offline run attempted ${evidence.egress.attempted} network requests`;
  return evidence.egress.controlsHeld ? null : `offline egress is ${evidence.egress.status}`;
}
