/**
 * An error's class name ends in `Error` or `Exception`. `name` is writable, so a name in any
 * other shape is not a class name and could carry the same URL or address the message does:
 * it is logged as `unknown`. The client's failure telemetry applies the same rule to its own
 * sink (`modules/garden-join-requests/analytics.ts`).
 */
export function loggableErrorName(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const { name } = error;
  return typeof name === "string" && /^[A-Za-z]{0,40}(Error|Exception)$/.test(name)
    ? name
    : "unknown";
}
