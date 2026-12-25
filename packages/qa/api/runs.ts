/** Run actions share the store lease with shard writes and publish by ETag. */

import { BlobPreconditionFailedError } from "@vercel/blob";

import { isSameOriginMutation, resolveCaller } from "../auth.js";
import {
  RUN_INDEX_PATH,
  type RunRecord,
  applyRunAction,
  latestRunFor,
  parseRunAction,
  runIndexView,
  runShardPath,
} from "../runs.js";
import {
  ensureRunIndex,
  fail,
  fallbackName,
  json,
  putConditional,
  putCreateOnly,
  readRunIndex,
  readShard,
  withStoreLock,
} from "../store.js";

const MAX_BODY_BYTES = 8 * 1024;

export async function GET(request: Request): Promise<Response> {
  const caller = await resolveCaller(request);
  if ("error" in caller) return json({ error: caller.error }, caller.status);
  try {
    const { index } = await ensureRunIndex(caller.allowlist);
    return json(runIndexView(index));
  } catch (error) {
    return fail(error, "the runs could not be read", "qa/runs");
  }
}

/**
 * Carry every named tester into the new run.
 *
 * `named` and the roster labels come from the shards of the run being served,
 * so a fresh run with no shards would ask every tester for their name again
 * and show short addresses until they answered. An empty-entries shard with
 * the person already set costs nothing and keeps the roster stable. It runs
 * under the same lease that published the new run, so a second rollover cannot
 * close that run before its names are in place. Best effort within the lease:
 * a failure here is logged, never a failed rollover.
 */
async function carryNames(allowlist: string[], sourceRunId: string, openedRunId: string, now: string): Promise<void> {
  await Promise.all(
    allowlist.map(async (address) => {
      try {
        const previous = await readShard(address, sourceRunId);
        const person = previous?.shard.person.trim();
        if (!person) return;
        await putCreateOnly(
          runShardPath(openedRunId, address),
          JSON.stringify({ address, person, updatedAt: now, entries: {} }),
        );
      } catch (error) {
        console.error(`qa/runs: could not carry ${fallbackName(address)}'s name into ${openedRunId}`, error);
      }
    }),
  );
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginMutation(request)) return json({ error: "cross-origin request refused" }, 403);
  const caller = await resolveCaller(request);
  if ("error" in caller) return json({ error: caller.error }, caller.status);

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return json({ error: "payload too large" }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: "invalid JSON" }, 400);
  }
  const action = parseRunAction(body);
  if ("error" in action) return json(action, 400);

  try {
    let inspected: RunRecord | null = null;
    // An expired lease can let another caller change the index. Reacquire
    // before retrying, and never replay over a change in our own environment.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const response = await withStoreLock(async () => {
        const { index, etag } = await ensureRunIndex(caller.allowlist);
        const latest = latestRunFor(index, action.environment) ?? null;
        if (attempt === 0) inspected = latest;
        const changedHere = (run: RunRecord | null | undefined) =>
          run?.id !== inspected?.id || run?.closedAt !== inspected?.closedAt;
        const conflict = (fresh: typeof index) => json({
          error: `the runs in ${action.environment} changed; check the run index and try again`,
          reason: "stale",
          ...runIndexView(fresh),
        }, 409);
        if (changedHere(latest)) return conflict(index);

        const now = new Date().toISOString();
        const next = applyRunAction(index, { ...action, by: caller.address, now });
        if ("error" in next) return json({ ...next, ...runIndexView(index) }, 409);
        try {
          await putConditional(RUN_INDEX_PATH, JSON.stringify(next.index), etag);
        } catch (error) {
          if (!(error instanceof BlobPreconditionFailedError)) throw error;
          const fresh = await readRunIndex();
          if (!fresh) throw error;
          return changedHere(latestRunFor(fresh.index, action.environment)) ? conflict(fresh.index) : null;
        }

        if (next.opened) {
          const source = latest ?? index.runs[index.runs.length - 1];
          await carryNames(caller.allowlist, source.id, next.opened.id, now);
        }
        return json({ ok: true, closed: next.closed, opened: next.opened, ...runIndexView(next.index) });
      });
      if (response) return response;
    }
    return json({ error: "the run index is busy; try again" }, 503);
  } catch (error) {
    return fail(error, "the run action could not be saved", "qa/runs");
  }
}
