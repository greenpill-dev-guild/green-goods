/**
 * JSON-RPC errors that mean the node or bundler refused the call outright:
 * invalid params (-32602) and the ERC-4337 bundler rejections (-32500 to
 * -32599). Two codes are deliberately left out because a node can return them
 * after its own broadcast: the generic server error (-32000), which also
 * carries "already known" and "nonce too low", and the internal error (-32603).
 */
function isRefusedByNetwork(code: number): boolean {
  return code === -32602 || (code <= -32500 && code >= -32599);
}

/** Whether an error, or one it wraps, is such a refusal: the call it answers was not taken. */
export function hasNetworkRefusal(error: unknown): boolean {
  const seen = new Set<object>();
  let cause = error;
  while (cause && typeof cause === "object" && !seen.has(cause)) {
    seen.add(cause);
    const code = "code" in cause ? Number((cause as { code: unknown }).code) : Number.NaN;
    if (Number.isInteger(code) && isRefusedByNetwork(code)) return true;
    cause = "cause" in cause ? (cause as { cause: unknown }).cause : undefined;
  }
  return false;
}
