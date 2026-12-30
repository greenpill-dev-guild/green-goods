import type { Address } from "../../types/domain";

function normalizeAddress(value: Address): string {
  return value.toLowerCase();
}

export const creditKeys = {
  all: (chainId: number) => ["greengoods", "credit", chainId] as const,
  loanPrefix: (chainId: number, loanId: bigint | string | number) =>
    [...creditKeys.all(chainId), "loan", String(loanId)] as const,
  loan: (chainId: number, loanId: bigint | string | number, viewer: Address) =>
    [...creditKeys.loanPrefix(chainId, loanId), normalizeAddress(viewer)] as const,
  subjectLoans: (
    chainId: number,
    poolId: bigint | string | number,
    subject: Address,
    viewer: Address
  ) =>
    [
      ...creditKeys.all(chainId),
      "subject-loans",
      String(poolId),
      normalizeAddress(subject),
      normalizeAddress(viewer),
    ] as const,
  poolStats: (chainId: number, poolId: bigint | string | number) =>
    [...creditKeys.all(chainId), "pool-stats", String(poolId)] as const,
  settlementRelationship: (chainId: number, disbursementId: bigint | string | number) =>
    [...creditKeys.all(chainId), "settlement-relationship", String(disbursementId)] as const,
} as const;
