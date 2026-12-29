import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function sourceContains(root: string, pattern: RegExp): boolean {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (entry.isDirectory() && sourceContains(path, pattern)) return true;
    if (entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name)) {
      if (pattern.test(readFileSync(path, "utf8"))) return true;
    }
  }
  return false;
}

describe("pool member disclosure", () => {
  it("keeps raw PoolMemberHistory out of client and admin source", () => {
    for (const packageName of ["client", "admin"]) {
      const root = resolve(process.cwd(), `../${packageName}/src`);
      expect(sourceContains(root, /\bPoolMemberHistory\b|\bpoolMemberHistories?\b/)).toBe(false);
    }
  });
});
