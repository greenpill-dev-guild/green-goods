import { UploadTimeoutError } from "../../modules/data/ipfs/pinata";
import { networkInformation } from "../app/network-information";

/**
 * Safari and Firefox name no connection type. Near 300 kbit/s, three photos side by side all
 * outlast their time limit and go again, where two fit; on faster links two cost a few seconds.
 */
const UNKNOWN_CONNECTION_LIMIT = 2;

function connectionConcurrencyLimit(): number {
  const conn = networkInformation();
  if (conn?.saveData) return 1;
  switch (conn?.effectiveType) {
    case "slow-2g":
    case "2g":
      return 1;
    case "3g":
      return 2;
    case "4g":
      return Number.POSITIVE_INFINITY;
    default:
      return UNKNOWN_CONNECTION_LIMIT;
  }
}

/**
 * Determines upload concurrency based on connection quality.
 * Uses the Network Information API when available; caps unknown connections
 * at 2 and Data Saver at 1.
 */
export function getUploadConcurrency(fileCount: number): number {
  const limit = connectionConcurrencyLimit();
  return Math.min(fileCount, limit);
}

/**
 * Runs async tasks with a concurrency limit, returning PromiseSettledResult[].
 * Maintains original array order regardless of completion order.
 */
async function pooledSettled<T>(
  tasks: (() => Promise<T>)[],
  concurrency: number
): Promise<PromiseSettledResult<T>[]> {
  if (concurrency >= tasks.length) {
    return Promise.allSettled(tasks.map((fn) => fn()));
  }

  const results: PromiseSettledResult<T>[] = new Array(tasks.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < tasks.length) {
      const i = nextIndex++;
      try {
        results[i] = { status: "fulfilled", value: await tasks[i]() };
      } catch (reason) {
        results[i] = { status: "rejected", reason };
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()));
  return results;
}

/**
 * Runs uploads side by side, then tries each that timed out once more on its own. Uploads that
 * share a weak link can all run past the time limit each has, and would again on every retry,
 * while one at a time they fit. The first to fail alone ends it: the link, not the sharing, is
 * what holds it up.
 */
export async function settleUploads<T>(
  tasks: (() => Promise<T>)[],
  concurrency: number
): Promise<PromiseSettledResult<T>[]> {
  const results = await pooledSettled(tasks, concurrency);
  if (concurrency < 2) return results;
  for (const [index, result] of results.entries()) {
    if (result.status === "fulfilled" || !(result.reason instanceof UploadTimeoutError)) continue;
    [results[index]] = await pooledSettled([tasks[index]], 1);
    if (results[index].status === "rejected") break;
  }
  return results;
}
