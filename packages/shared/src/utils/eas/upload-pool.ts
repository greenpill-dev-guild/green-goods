import { networkInformation } from "../app/network-information";

const UNKNOWN_CONNECTION_LIMIT = 3;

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
 * at 3 and Data Saver at 1.
 */
export function getUploadConcurrency(fileCount: number): number {
  const limit = connectionConcurrencyLimit();
  return Math.min(fileCount, limit);
}

/**
 * Runs async tasks with a concurrency limit, returning PromiseSettledResult[].
 * Maintains original array order regardless of completion order.
 */
export async function pooledSettled<T>(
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
