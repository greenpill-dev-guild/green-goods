/**
 * A log search that walks back from the latest block in bounded spans, so it keeps working as a
 * chain grows past what one query may span, and halves a span a provider refuses, down to a
 * floor, before giving up. Shared by every read that looks for one event of a known id.
 *
 * @module modules/commitment-pooling/chain-log-scan
 */

/** How many blocks one log query spans at first; public RPCs refuse much wider ranges. */
const SCAN_SPAN = 500_000n;
/** The narrowest span tried when a provider refuses a wider one. */
const SCAN_MIN_SPAN = 10_000n;

/**
 * The newest log `read` finds from `fromBlock` on, or null when no span holds one. `read` queries
 * one range; a refused range is tried again narrower, and below the floor the error is thrown.
 */
export async function scanLogsBack<T>(input: {
  client: { getBlockNumber(): Promise<bigint> };
  fromBlock: bigint;
  read: (range: { fromBlock: bigint; toBlock: bigint }) => Promise<readonly T[]>;
}): Promise<T | null> {
  let span = SCAN_SPAN;
  let toBlock = await input.client.getBlockNumber();
  while (toBlock >= input.fromBlock) {
    const fromBlock = toBlock - input.fromBlock >= span ? toBlock - span + 1n : input.fromBlock;
    let logs: readonly T[];
    try {
      logs = await input.read({ fromBlock, toBlock });
    } catch (error) {
      if (span <= SCAN_MIN_SPAN) throw error;
      span = span / 2n > SCAN_MIN_SPAN ? span / 2n : SCAN_MIN_SPAN;
      continue;
    }
    if (logs.length) return logs.at(-1)!;
    if (fromBlock === input.fromBlock) break;
    toBlock = fromBlock - 1n;
  }
  return null;
}
