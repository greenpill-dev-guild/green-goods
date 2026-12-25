/**
 * Runs — one team pass over the catalog, versioned in the store.
 *
 * The QA app used to keep one verdict per case per tester and overwrite it on
 * re-record, so a re-QA erased the very session it was checking. A run makes
 * a pass immutable: testers record into the open run, a rollover closes it and
 * opens its successor in one conditional write, and the next pass compares
 * itself against the closed one. Each environment has its own run lifecycle.
 *
 * This module is pure — no Blob, no Node — so the deployed functions and the
 * local rehearsal server (`dev.mjs`, which imports it as `./runs.ts`) share one
 * definition of what a run is. It is written in erasable TypeScript only,
 * because Node strips the types at import time without a build step: no enums,
 * no namespaces, no constructor parameter properties.
 */

export const RUN_INDEX_PATH = "qa/runs.json";
export const LEGACY_SHARD_PREFIX = "qa/entries/";
export const FIRST_RUN_ID = "run-1";
export const LEGACY_RUN_LABEL = "Baseline";
export const ENVIRONMENTS = ["production", "beta", "local"];
export const BUILD_SURFACES = ["client", "admin", "website"];
export const MAX_LABEL_LENGTH = 60;

const RUN_ID = /^run-([1-9]\d{0,5})$/;
const BUILD_SHA = /^[0-9a-f]{7,40}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const MAX_REVISION_LENGTH = 64;
const MAX_RUNS = 10_000;

export type Environment = "production" | "beta" | "local";

/** Which catalog build the run opened with; `null` for the migrated baseline. */
interface RunCatalog {
  revision: string;
  activeCases: number;
}

interface RunBuilds {
  client?: string;
  admin?: string;
  website?: string;
}

/** The span of recording a closed run covers. */
export interface RunWindow {
  from: string;
  to: string;
}

export interface RunRecord {
  /** `run-N`; N is also carried as `n` so nothing parses the id back. */
  id: string;
  n: number;
  label: string;
  /** The migrated legacy store: last-known verdicts, not a dated walk. */
  legacy?: true;
  openedAt: string;
  /** Lowercase address, or null for the migrated baseline nobody opened. */
  openedBy: string | null;
  closedAt?: string;
  closedBy?: string;
  environment: Environment;
  catalog: RunCatalog | null;
  builds: RunBuilds;
  /** Null while open; set when the run closes. */
  window: RunWindow | null;
}

export interface RunIndex {
  version: 1;
  updatedAt: string;
  runs: RunRecord[];
}

type RunAction = {
  environment: Environment;
  expectedOpenRun?: string | null;
} & (
  | { action: "close" }
  | { action: "open" | "rollover"; label: string; builds: RunBuilds; catalog: RunCatalog | null }
);

export function runShardPrefix(runId: string): string {
  return `qa/runs/${runId}/entries/`;
}

export function runShardPath(runId: string, address: string): string {
  return `${runShardPrefix(runId)}${address.toLowerCase()}.json`;
}

export function legacyShardPath(address: string): string {
  return `${LEGACY_SHARD_PREFIX}${address.toLowerCase()}.json`;
}

/** "Run 2 · Re-QA 2026-09-08" — the same phrase the page and the scripts print. */
export function describeRun(run: Pick<RunRecord, "n" | "label">): string {
  return `Run ${run.n} · ${run.label}`;
}

function validDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/** The id when it is well-formed, else null. Never trusts the request's shape. */
function validateRunId(value: unknown): string | null {
  return typeof value === "string" && RUN_ID.test(value) ? value : null;
}

function validateEnvironment(value: unknown): Environment | null {
  return typeof value === "string" && ENVIRONMENTS.includes(value) ? (value as Environment) : null;
}

export function parseRunSelector(value: string) {
  if (validateRunId(value)) return { id: value };
  const [kind, suffix, extra] = value.split(":");
  if ((kind !== "open" && kind !== "latest-closed") || extra !== undefined) return null;
  const environment = validateEnvironment(suffix);
  if (suffix !== undefined && !environment) return null;
  return { kind, environment };
}

export const RUN_SELECTOR_ERROR = "--run must be open, latest-closed, or a run id such as run-2. Add :production, :beta, or :local to scope open or latest-closed.";

/** A label is a human phrase, so the only rules are "present" and "fits a line". */
function cleanLabel(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, MAX_LABEL_LENGTH) : "";
}

/**
 * Build SHAs are optional per surface; a present value must be a hex SHA so a
 * run never records "latest" or a branch name as its build under test.
 */
function cleanBuilds(value: unknown): RunBuilds | null {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const builds: RunBuilds = {};
  for (const [surface, sha] of Object.entries(value as Record<string, unknown>)) {
    if (!BUILD_SURFACES.includes(surface)) return null;
    if (sha === undefined || sha === null || sha === "") continue;
    if (typeof sha !== "string" || !BUILD_SHA.test(sha.trim().toLowerCase())) return null;
    builds[surface as keyof RunBuilds] = sha.trim().toLowerCase();
  }
  return builds;
}

function cleanCatalog(value: unknown): RunCatalog | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Partial<RunCatalog>;
  if (typeof candidate.revision !== "string" || !candidate.revision.trim()) return null;
  if (candidate.revision.length > MAX_REVISION_LENGTH) return null;
  if (!Number.isInteger(candidate.activeCases) || (candidate.activeCases as number) < 0) return null;
  return { revision: candidate.revision, activeCases: candidate.activeCases as number };
}

function runRecordShapeError(run: unknown, position: number): string | null {
  if (!run || typeof run !== "object" || Array.isArray(run)) return `run ${position} is not an object`;
  const record = run as Partial<RunRecord>;
  const id = validateRunId(record.id);
  if (!id) return `run ${position} has an invalid id`;
  const n = Number(RUN_ID.exec(id)?.[1]);
  if (record.n !== n) return `${id} carries the wrong number`;
  if (typeof record.label !== "string" || !record.label.trim() || record.label.length > MAX_LABEL_LENGTH) {
    return `${id} has no valid label`;
  }
  if (record.legacy !== undefined && record.legacy !== true) return `${id} has an invalid legacy flag`;
  if (!validDate(record.openedAt)) return `${id} has no valid openedAt`;
  if (record.openedBy !== null && (typeof record.openedBy !== "string" || !ADDRESS.test(record.openedBy))) {
    return `${id} has no valid openedBy`;
  }
  if (record.closedAt !== undefined) {
    if (!validDate(record.closedAt)) return `${id} has an invalid closedAt`;
    if (Date.parse(record.closedAt) < Date.parse(record.openedAt)) return `${id} closes before it opens`;
    if (typeof record.closedBy !== "string" || !ADDRESS.test(record.closedBy)) return `${id} has no valid closedBy`;
  } else if (record.closedBy !== undefined) {
    return `${id} names a closer while open`;
  }
  if (!validateEnvironment(record.environment)) return `${id} has no valid environment`;
  if (record.catalog !== null && cleanCatalog(record.catalog) === null) return `${id} has an invalid catalog`;
  if (cleanBuilds(record.builds) === null || record.builds === undefined) return `${id} has invalid builds`;
  if (record.window !== null) {
    const window = record.window as Partial<RunWindow> | undefined;
    if (!window || typeof window !== "object" || !validDate(window.from) || !validDate(window.to)) {
      return `${id} has an invalid window`;
    }
    if (Date.parse(window.to) < Date.parse(window.from)) return `${id} has a window that ends before it starts`;
  }
  return null;
}

/**
 * Why a parsed index is not one, or null when it is fine.
 *
 * A malformed index would fail every poll for every tester, so the reader
 * refuses it the way a malformed shard is refused: a 503 is recoverable,
 * serving a broken run list to a live session is not. An open run must be
 * the newest in its own environment.
 */
export function runIndexShapeError(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "run index is not an object";
  const index = parsed as Partial<RunIndex>;
  if (index.version !== 1) return "run index has an unsupported version";
  if (!validDate(index.updatedAt)) return "run index has no valid updatedAt";
  if (!Array.isArray(index.runs) || index.runs.length === 0) return "run index has no runs";
  if (index.runs.length > MAX_RUNS) return "run index has too many runs";
  const seen = new Set<string>();
  let previousN = 0;
  const open = new Set<Environment>();
  for (const [position, run] of index.runs.entries()) {
    const problem = runRecordShapeError(run, position + 1);
    if (problem) return problem;
    const record = run as RunRecord;
    if (seen.has(record.id)) return `${record.id} appears twice`;
    seen.add(record.id);
    if (record.n <= previousN) return `${record.id} is out of order`;
    previousN = record.n;
    if (open.has(record.environment)) return `the open run is not the newest run in ${record.environment}`;
    if (record.closedAt === undefined) open.add(record.environment);
  }
  return null;
}

export function openRuns(index: RunIndex): Partial<Record<Environment, RunRecord>> {
  const open: Partial<Record<Environment, RunRecord>> = {};
  for (const run of index.runs) {
    if (!run.closedAt) open[run.environment] = run;
  }
  return open;
}

export function latestRunFor(index: RunIndex, environment: Environment): RunRecord | undefined {
  for (let i = index.runs.length - 1; i >= 0; i -= 1) {
    if (index.runs[i].environment === environment) return index.runs[i];
  }
  return undefined;
}

export function openRunFor(index: RunIndex, environment: Environment): RunRecord | undefined {
  const run = latestRunFor(index, environment);
  return run?.closedAt ? undefined : run;
}

export function openRunIds(index: RunIndex): Partial<Record<Environment, string>> {
  return Object.fromEntries(Object.entries(openRuns(index)).map(([environment, run]) => [environment, run.id]));
}

export function runIndexView(index: RunIndex) {
  return { runs: index.runs, openRuns: openRunIds(index) };
}

function defaultOpenRun(index: RunIndex): RunRecord | undefined {
  const open = openRuns(index);
  const candidates = Object.values(open);
  return open.beta ?? (candidates.length === 1 ? candidates[0] : undefined);
}

export function describeOpenRuns(index: RunIndex): string {
  return Object.entries(openRunIds(index)).map(([environment, id]) => `${environment}: ${id}`).join(", ") || "none";
}

export function findRun(index: RunIndex, runId: string): RunRecord | undefined {
  return index.runs.find((run) => run.id === runId);
}

/**
 * Run 1 as the migrated legacy store: last-known verdicts rather than a dated
 * walk, so its window is the span of everything ever recorded, and nobody is
 * recorded as having opened it.
 */
export function legacyRunRecord(
  shards: Array<{ entries: Record<string, { at: string }> } | null>,
  now: string,
): RunRecord {
  let from: string | null = null;
  let to: string | null = null;
  for (const shard of shards) {
    if (!shard) continue;
    for (const entry of Object.values(shard.entries)) {
      if (!validDate(entry.at)) continue;
      if (from === null || Date.parse(entry.at) < Date.parse(from)) from = entry.at;
      if (to === null || Date.parse(entry.at) > Date.parse(to)) to = entry.at;
    }
  }
  return {
    id: FIRST_RUN_ID,
    n: 1,
    label: LEGACY_RUN_LABEL,
    legacy: true,
    openedAt: from ?? now,
    openedBy: null,
    environment: "beta",
    catalog: null,
    builds: {},
    window: from && to ? { from, to } : null,
  };
}

export function initialIndex(first: RunRecord, now: string): RunIndex {
  return { version: 1, updatedAt: now, runs: [first] };
}

/** Validate the run action identically in the deployed and rehearsal endpoints. */
export function parseRunAction(parsed: unknown): RunAction | { error: string } {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { error: "body must be a JSON object" };
  const body = parsed as Record<string, unknown>;
  const { action } = body;
  if (action !== "open" && action !== "close" && action !== "rollover") {
    return { error: "action must be open, close, or rollover" };
  }
  const environment = validateEnvironment(body.environment);
  if (!environment) return { error: "environment must be production, beta, or local" };
  const expectedOpenRun = body.expectedOpenRun == null ? body.expectedOpenRun : validateRunId(body.expectedOpenRun);
  if (expectedOpenRun === null && body.expectedOpenRun !== null) return { error: "expectedOpenRun is malformed" };
  if (action === "close") return { action, environment, expectedOpenRun };
  const label = cleanLabel(body.label);
  if (!label) return { error: "a label for the new run is required" };
  const builds = cleanBuilds(body.builds);
  if (!builds) return { error: "build SHAs must be 7 to 40 hex characters, for client, admin, or website" };
  const catalog = cleanCatalog(body.catalog);
  if (body.catalog != null && !catalog) return { error: "catalog must carry a revision and an activeCases count" };
  return { action, environment, expectedOpenRun, label, builds, catalog };
}

/** Apply a transition to one environment. The store publishes the new index conditionally. */
export function applyRunAction(
  index: RunIndex,
  input: RunAction & { by: string; now: string },
):
  | { index: RunIndex; closed: RunRecord | null; opened: RunRecord | null }
  | { error: string; reason: "stale" | "already-open" | "no-open-run" } {
  const { action, environment, expectedOpenRun, by, now } = input;
  const current = openRunFor(index, environment);
  if (expectedOpenRun !== undefined && expectedOpenRun !== (current?.id ?? null)) {
    return { error: `the open run in ${environment} changed; check the run index and try again`, reason: "stale" };
  }
  if (action === "open" && current) return { error: `${environment} already has an open run`, reason: "already-open" };
  if (action === "close" && !current) return { error: `${environment} has no open run`, reason: "no-open-run" };

  const closed: RunRecord | null = current ? {
    ...current,
    closedAt: now,
    closedBy: by,
    // The migrated baseline starts at its earliest recorded entry.
    window: { from: current.window?.from ?? current.openedAt, to: now },
  } : null;
  const n = index.runs[index.runs.length - 1].n + 1;
  const opened: RunRecord | null = action === "close" ? null : {
    id: `run-${n}`,
    n,
    label: input.label,
    openedAt: now,
    openedBy: by,
    environment,
    catalog: input.catalog,
    builds: input.builds,
    window: null,
  };
  const runs = index.runs.map((run) => run.id === closed?.id ? closed : run);
  if (opened) runs.push(opened);
  return { index: { version: 1, updatedAt: now, runs }, closed, opened };
}

export function selectReadRun(index: RunIndex, requested: string | null, environment: string | null):
  | RunRecord
  | { status: number; error: string } {
  if (requested !== null) {
    if (environment !== null) return { status: 400, error: "choose run or environment" };
    const run = validateRunId(requested) && findRun(index, requested);
    return run || { status: 404, error: `run ${requested.slice(0, 32)} does not exist here` };
  }
  if (environment !== null) {
    const env = validateEnvironment(environment);
    if (!env) return { status: 400, error: "environment must be production, beta, or local" };
    return openRunFor(index, env) ?? { status: 404, error: `${env} has no open run` };
  }
  return defaultOpenRun(index) ?? {
    status: 400,
    error: `choose a run or environment (open runs: ${describeOpenRuns(index)})`,
  };
}

export function closedRunRefusal(index: RunIndex, run: RunRecord) {
  return {
    status: 409,
    error: `${describeRun(run)} is closed`,
    reason: "closed",
    closedAt: run.closedAt,
    openRuns: openRunIds(index),
  };
}

export function selectWriteRun(index: RunIndex, requested: unknown) {
  // Pre-runs clients omitted the id. Apply the same unambiguous default as a read.
  if (requested === undefined || requested === null || requested === "") {
    const selected = selectReadRun(index, null, null);
    return "status" in selected ? { ...selected, openRuns: openRunIds(index) } : selected;
  }
  const runId = validateRunId(requested);
  if (!runId) return { status: 400, error: "run id is malformed" };
  const run = findRun(index, runId);
  if (!run) {
    return { status: 409, error: `run ${runId} does not exist here`, reason: "unknown", openRuns: openRunIds(index) };
  }
  return run.closedAt ? closedRunRefusal(index, run) : run;
}
