/** Custom waitFor without DOM dependency */
export async function waitFor(
  callback: () => void | Promise<void>,
  options: { timeout?: number } = {}
): Promise<void> {
  const { timeout = 5000 } = options;
  const start = Date.now();

  while (true) {
    try {
      await callback();
      return;
    } catch {
      if (Date.now() - start >= timeout) {
        throw new Error(`waitFor timed out after ${timeout}ms`);
      }
      await Promise.resolve();
    }
  }
}
