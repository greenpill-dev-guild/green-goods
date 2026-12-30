/**
 * Whitespace collapsed to single spaces, then trimmed, so a pasted paragraph cannot break a
 * single-line row; null when nothing is left.
 */
export function collapseLine(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const collapsed = value.replace(/\s+/g, " ").trim();
  return collapsed.length > 0 ? collapsed : null;
}
