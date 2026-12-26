/** @vitest-environment node */

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { queryKeys } from "../config/query-keys";

const BORROWER = "0x1111111111111111111111111111111111111111";
const VIEWER = "0x2222222222222222222222222222222222222222";

function sourceContains(root: string, pattern: RegExp): boolean {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (entry.isDirectory() && sourceContains(path, pattern)) return true;
    if (
      entry.isFile() &&
      /\.(?:ts|tsx)$/.test(entry.name) &&
      pattern.test(readFileSync(path, "utf8"))
    ) {
      return true;
    }
  }
  return false;
}

describe("Credit records", () => {
  it("isolates every Credit query key by chain and viewer", () => {
    const prefix = queryKeys.credit.all(42161);
    const keys = [
      queryKeys.credit.loan(42161, 11n, BORROWER),
      queryKeys.credit.subjectLoans(42161, 7n, BORROWER, BORROWER),
      queryKeys.credit.poolStats(42161, 7n),
      queryKeys.credit.settlementRelationship(42161, 501n),
    ];
    for (const key of keys) expect(key.slice(0, prefix.length)).toEqual(prefix);
    expect(queryKeys.credit.all(42161)).not.toEqual(queryKeys.credit.all(42220));
    expect(queryKeys.credit.loan(42161, 11n, BORROWER)).not.toEqual(
      queryKeys.credit.loan(42161, 11n, VIEWER)
    );
    expect(queryKeys.credit.subjectLoans(42161, 7n, BORROWER, BORROWER)).not.toEqual(
      queryKeys.credit.subjectLoans(42161, 7n, BORROWER, VIEWER)
    );
  });

  it("keeps raw borrower entities and generated indexer types out of client/admin", () => {
    const rawBinding =
      /@green-goods\/indexer|packages\/indexer\/\.envio|modules\/commitment-pooling\/data-credit|\b(?:CreditLoanProjection|LoanEvent|getCreditLoan|getCreditLoansForSubject)\b|\bLoan\s*\(\s*(?:where|limit|order_by)/;
    for (const packageName of ["client", "admin"]) {
      expect(sourceContains(resolve(process.cwd(), `../${packageName}/src`), rawBinding)).toBe(
        false
      );
    }
  });
});
