// Safety helpers for live write cases (*.writes.ts). A live write spends a single-use approval, so
// a case should fail on the product, never on its own timing, cleanup or an unproven path:
// - untilIndexed waits for the indexer, reloading, instead of looking once too early;
// - withRestore puts a setting the case changed back, whatever its checks find;
// - previewVerdict lets a live case write only after its read-only preview passed in the same job.
// Each records what it did; tests/production-qa/qa-test.ts adds the record to the case's receipt
// as `writeSafety`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** One wait for the indexer: what was waited for, how many looks it took, and whether it showed. */
interface IndexedWait {
  label: string;
  looks: number;
  waitedMs: number;
  outcome: "seen" | "not seen";
}

/** One setting a case changed: its values before, after the change and after the restore. */
interface RestoreRecord {
  name: string;
  original: string;
  changed?: string;
  restored?: string;
  /** unchanged: the change never landed, so nothing was restored. */
  outcome: "unchanged" | "restored" | "not restored" | "restore failed" | "unknown";
  error?: string;
}

/** Whether a live case's read-only preview passed in this job, and so whether it may write. */
interface PreviewDecision {
  preview: string;
  job: string;
  passed: boolean;
  reason?: string;
  /** When the preview's receipt was written. */
  at?: string;
}

/** What the helpers did in one case, for its receipt. */
interface WriteSafetyRecord {
  indexed: IndexedWait[];
  restores: RestoreRecord[];
  preview?: PreviewDecision;
}

const empty = (): WriteSafetyRecord => ({ indexed: [], restores: [] });
let current = empty();

/**
 * The record of the case that is ending, or undefined when it used no helper; the next case starts
 * empty. qa-test.ts calls this when a case starts and again for its receipt.
 */
export function takeWriteSafety(): WriteSafetyRecord | undefined {
  const record = current;
  current = empty();
  return record.indexed.length || record.restores.length || record.preview ? record : undefined;
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  // Playwright's messages carry ANSI colours and a call log; the first line says what failed.
  return text.replace(ANSI, "").split("\n")[0].trim();
}

/** A value as a receipt shows it: JSON, with bigints as decimal strings, kept short. */
function shown(value: unknown): string {
  const text =
    JSON.stringify(value, (_, part) => (typeof part === "bigint" ? part.toString() : part)) ??
    String(value);
  return text.length > 300 ? `${text.slice(0, 297)}...` : text;
}

/** The page methods untilIndexed uses, so a test can pass a stand-in. */
interface ReloadablePage {
  reload(): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
}

interface UntilIndexedOptions<P> {
  /** How long the indexer may take. Five minutes by default. */
  timeoutMs?: number;
  /** How long to wait after a failed look before reloading. Twenty seconds by default. */
  reloadEveryMs?: number;
  /** What is waited for, as the record and the failure name it. */
  label?: string;
  /**
   * Runs before each reload. The App and the Hub can show a saved reading again after a reload
   * until it goes stale; drop it here when the case needs a fresh read (for the commitment queue,
   * `forgetQueueReading` in qa-injection-device.ts).
   */
  beforeReload?: (page: P) => Promise<unknown>;
  /** The clock, in ms; tests pass their own. */
  now?: () => number;
}

/**
 * Looks for a change the indexer has to catch up with, reloading the page between looks, until
 * `check` passes or the time runs out. `check` should be quick: an `expect` with a short timeout
 * (a few seconds) on the page as it stands. The failure names what was waited for, how long and how
 * many looks it took, and the last look's error.
 */
export async function untilIndexed<P extends ReloadablePage>(
  page: P,
  check: (page: P) => Promise<unknown>,
  options: UntilIndexedOptions<P> = {}
): Promise<void> {
  const {
    timeoutMs = 300_000,
    reloadEveryMs = 20_000,
    label = "the indexed change",
    now = Date.now,
  } = options;
  const started = now();
  let looks = 0;
  let last: unknown;
  for (;;) {
    looks++;
    try {
      await check(page);
      current.indexed.push({ label, looks, waitedMs: now() - started, outcome: "seen" });
      return;
    } catch (error) {
      last = error;
    }
    if (now() - started + reloadEveryMs > timeoutMs) break;
    await page.waitForTimeout(reloadEveryMs);
    await options.beforeReload?.(page);
    await page.reload();
  }
  const waitedMs = now() - started;
  current.indexed.push({ label, looks, waitedMs, outcome: "not seen" });
  throw new Error(
    `${label} did not show within ${Math.round(waitedMs / 1000)}s (${looks} looks, reloading every ${Math.round(reloadEveryMs / 1000)}s); the last look saw: ${messageOf(last)}`
  );
}

interface RestoreSpec<T> {
  /** The setting, as the record and any failure name it. */
  name: string;
  /** Reads the setting as it stands; called before the change, after it, and after the restore. */
  read(): Promise<T>;
  /** Makes the change under test. */
  change(): Promise<unknown>;
  /** Puts the original back. A write too, so the case's approval must cover it. */
  restore(original: T): Promise<unknown>;
  /** The case's checks on the changed setting. They may fail; the setting is restored either way. */
  verify?(changed: T): Promise<unknown>;
  /** Whether two readings are the same setting. Compares their JSON by default. */
  same?(a: T, b: T): boolean;
}

/**
 * Reads a setting, changes it, runs the case's checks and restores the original whenever the change
 * landed, whether the checks passed or not. Whether it landed is read again rather than assumed, so
 * a change that threw after reaching the chain is restored too, and one that never landed costs no
 * restore. Resolves with the changed reading. A failed restore fails the case, and keeps the case's
 * own failure beside it.
 */
export async function withRestore<T>(spec: RestoreSpec<T>): Promise<T> {
  const same = spec.same ?? ((a: T, b: T) => shown(a) === shown(b));
  const original = await spec.read();
  const record: RestoreRecord = {
    name: spec.name,
    original: shown(original),
    outcome: "unchanged",
  };
  current.restores.push(record);
  let failure: { error: unknown } | undefined;
  let changed: T | undefined;
  try {
    await spec.change();
    changed = await spec.read();
    record.changed = shown(changed);
    if (same(changed, original))
      throw new Error(`${spec.name} still reads ${record.original} after the change`);
    await spec.verify?.(changed);
  } catch (error) {
    failure = { error };
  }

  let problem: string | undefined;
  let now: T | undefined;
  try {
    now = await spec.read();
  } catch (error) {
    record.outcome = "unknown";
    record.error = messageOf(error);
    problem = `${spec.name} could not be read after the change, so whether to restore it is unknown: ${record.error}`;
  }
  if (!problem && !same(now as T, original)) {
    try {
      await spec.restore(original);
      const after = await spec.read();
      record.restored = shown(after);
      record.outcome = same(after, original) ? "restored" : "not restored";
      if (record.outcome === "not restored")
        problem = `${spec.name} reads ${record.restored} after the restore, not ${record.original}`;
    } catch (error) {
      record.outcome = "restore failed";
      record.error = messageOf(error);
      problem = `${spec.name} was changed and its restore failed: ${record.error}`;
    }
  }

  if (failure && problem)
    throw new Error(`${messageOf(failure.error)}; and ${problem}`, { cause: failure.error });
  if (failure) throw failure.error;
  if (problem) throw new Error(problem);
  return changed as T;
}

/** The parts of a case receipt the preview gate reads. */
interface ReceiptFields {
  kind?: unknown;
  at?: unknown;
  job?: unknown;
  environment?: unknown;
  verdict?: unknown;
  blockedReason?: unknown;
  failure?: unknown;
}

/**
 * The read-only previews a write step in another file waits on (previewPassed in qa-membership.ts
 * and app-join-request.writes.ts, memberStatePassed in garden-membership.writes.ts). The writes
 * config runs these first in a job, whatever their file, so a role restore never stops Blocked
 * because its preview's file sorts after it. A gate missing here fails loudly when it is read.
 */
export const GATE_PREVIEWS = [
  "QA-DEPARTURE-SHEET",
  "QA-GARDEN-JOINING",
  "QA-JOIN-APP-QUEUE",
  "QA-JOIN-ASK-FORM",
  "QA-JOIN-QUEUE",
  "QA-MEMBER-PASTE",
  "QA-MEMBER-ROLES",
  "QA-MEMBER-STATE",
  "QA-STEWARD-ENTRY",
  "QA-STEWARD-QUEUE",
] as const;

/** A write step's gate: `preview` must be one GATE_PREVIEWS names, and have passed in this job. */
export function gatePreviewVerdict(preview: string, evidenceDir: string): PreviewDecision {
  if (!(GATE_PREVIEWS as readonly string[]).includes(preview))
    throw new Error(
      `${preview} gates a write step but is not in GATE_PREVIEWS (tests/fixtures/qa-write-safety.ts), so the writes config would not run it first`
    );
  return previewVerdict(preview, evidenceDir);
}

/**
 * Whether the live case may write: its read-only preview (a `QA-*` case in the same file) must
 * have passed in this job and environment, as its receipt in `evidenceDir` says. The receipt
 * carries the preview's final verdict, so a refused write or an injected-state failure at its
 * teardown counts against it. The newest receipt decides. A live case that is not allowed is
 * Blocked by its spec, before it authorizes any write.
 */
export function previewVerdict(
  preview: string,
  evidenceDir: string,
  options: { job?: string; environment?: string } = {}
): PreviewDecision {
  const job = options.job ?? process.env.GREEN_GOODS_QA_JOB ?? "";
  const decide = (decision: Omit<PreviewDecision, "preview" | "job">): PreviewDecision => {
    current.preview = { preview, job, ...decision };
    return current.preview;
  };
  if (!job)
    return decide({ passed: false, reason: "no job is named, so no preview can vouch for it" });
  const prefix = `${preview.toLowerCase()}-`;
  let names: string[] = [];
  try {
    names = readdirSync(evidenceDir).filter(
      (name) => name.startsWith(prefix) && name.endsWith(".json")
    );
  } catch {
    names = [];
  }
  const receipts = names
    .map((name) => {
      try {
        return JSON.parse(readFileSync(join(evidenceDir, name), "utf8")) as ReceiptFields;
      } catch {
        return undefined;
      }
    })
    .filter(
      (receipt): receipt is ReceiptFields =>
        !!receipt &&
        receipt.kind === preview &&
        receipt.job === job &&
        (!options.environment || receipt.environment === options.environment)
    )
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const latest = receipts[0];
  if (!latest)
    return decide({
      passed: false,
      reason: `its read-only preview ${preview} has not run in job ${job}; run the previews first`,
    });
  const at = typeof latest.at === "string" ? latest.at : undefined;
  if (latest.verdict === "pass") return decide({ passed: true, at });
  const why = latest.blockedReason ?? latest.failure;
  return decide({
    passed: false,
    at,
    reason: `its read-only preview ${preview} ended ${String(latest.verdict)} in job ${job}${why ? `: ${String(why)}` : ""}`,
  });
}
