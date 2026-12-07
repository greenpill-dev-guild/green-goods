/** One query's read state, as TanStack Query reports it. */
interface QueryRead {
  isLoading: boolean;
  isError: boolean;
  data: unknown;
}

/**
 * Where the pool console's reads stand. A failed refetch keeps the last good data beside its
 * error, and the console refetches on its own, so a pool already read stays on screen with a
 * refresh note (PRD-1648). Only a read with nothing to show is an error.
 *
 * @param dependents The reads that follow the pool's own; empty while there is no pool.
 */
export function selectConsoleRead(pool: QueryRead, dependents: readonly QueryRead[]) {
  const reads = [pool, ...dependents];
  const isError = reads.some((read) => read.isError && read.data === undefined);
  return {
    isLoading: reads.some((read) => read.isLoading),
    isError,
    /** A refresh failed while an earlier read is still on screen. */
    refreshFailed: reads.some((read) => read.isError) && !isError,
  };
}
