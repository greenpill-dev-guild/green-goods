/**
 * Query keys for public read-side hooks (Living Archive journal).
 *
 * Public reads compose Envio (gardens, actions, hypercert linkage) and EAS
 * (works, garden assessments). Pages such as `/gardens` and `/impact` consume
 * these without auth.
 *
 * Per react-patterns Rule 7: serialize objects in keys for stable references.
 */

import type { Address } from "../../types/domain";

export const publicKeys = {
  all: ["greengoods", "public"] as const,

  /** Public gardens list (sites). */
  gardens: (chainId: number) => ["greengoods", "public", "gardens", chainId] as const,
  gardenDiscovery: (chainId: number) =>
    ["greengoods", "public", "gardens", chainId, "discovery"] as const,

  /** Single public garden detail by slug or address. */
  gardenDetail: (slugOrAddress: string, chainId: number) =>
    ["greengoods", "public", "gardenDetail", slugOrAddress.toLowerCase(), chainId] as const,

  /** One garden's passport of promises, vouchers and payments. */
  gardenPassport: (garden: Address | undefined, chainId: number) =>
    ["greengoods", "public", "gardenPassport", garden?.toLowerCase() ?? "none", chainId] as const,

  gardenCertificateMetadata: (
    gardenId: string,
    chainId: number,
    records: readonly { id: string; metadataUri?: string }[]
  ) =>
    [
      "greengoods",
      "public",
      "gardenCertificateMetadata",
      gardenId.toLowerCase(),
      chainId,
      records.map(({ id, metadataUri }) => [id, metadataUri]),
    ] as const,

  /** Network-wide aggregate stats. */
  stats: (chainId: number) => ["greengoods", "public", "stats", chainId] as const,

  /** Approved work of a set of gardens, shared by the public aggregates on a page. */
  approvedWorks: (chainId: number, gardenIds: readonly string[]) =>
    [
      "greengoods",
      "public",
      "approvedWorks",
      chainId,
      gardenIds
        .map((id) => id.toLowerCase())
        .sort()
        .join(","),
    ] as const,

  /** The decisions on works already read, as they are now. Shares a request, never an answer. */
  currentApprovals: (chainId: number, workUIDs: readonly string[]) =>
    [
      "greengoods",
      "public",
      "currentApprovals",
      chainId,
      workUIDs
        .map((uid) => uid.toLowerCase())
        .sort()
        .join(","),
    ] as const,

  /** Visitor-safe public impact evidence slice. */
  impactEvidence: (chainId: number, page: number, pageSize: number) =>
    ["greengoods", "public", "impactEvidence", chainId, page, pageSize] as const,

  /** Address-free Commitment Pooling aggregates for the public impact page. */
  commitmentImpact: (chainId: number) =>
    ["greengoods", "public", "commitmentImpact", chainId] as const,
} as const;
