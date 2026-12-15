import type { GardenJoinRequestKind } from "../../public-contracts/join-requests";

const countsKey = (chainId: number, garden: string, account: string) =>
  ["garden-join-requests", "count", chainId, garden.toLowerCase(), account.toLowerCase()] as const;

export const gardenJoinRequestKeys = {
  all: ["greengoods", "garden-join-requests"] as const,
  availability: () => ["greengoods", "garden-join-requests", "availability"] as const,
  // Private session data: excluded from the persisted reading namespace and
  // removed by the existing Auth logout path (namespace !== "greengoods").
  target: (chainId: number, account: string, kind: GardenJoinRequestKind, authMode = "none") =>
    ["garden-join-requests", "target", chainId, account.toLowerCase(), authMode, kind] as const,
  /** Every waiting count of one garden read for one account, whichever queue it counts. */
  counts: countsKey,
  /** The garden's total, or one queue's (`kind`). */
  count: (chainId: number, garden: string, account: string, kind?: GardenJoinRequestKind) =>
    [...countsKey(chainId, garden, account), kind ?? "every"] as const,
  /**
   * Members' emails a garden's stewards may see: personal data, so it lives in this private
   * namespace, never persisted and dropped at sign-out. `members` is the sorted, lower-cased
   * address list joined, so the key is stable across renders.
   */
  memberEmails: (chainId: number, garden: string, account: string, members: string) =>
    [
      "garden-join-requests",
      "member-emails",
      chainId,
      garden.toLowerCase(),
      account.toLowerCase(),
      members,
    ] as const,
  /** Every members' email read for one garden and account, whichever members it asked about. */
  memberEmailsForGarden: (chainId: number, garden: string, account: string) =>
    [
      "garden-join-requests",
      "member-emails",
      chainId,
      garden.toLowerCase(),
      account.toLowerCase(),
    ] as const,
  self: (
    chainId: number,
    garden: string,
    account: string,
    authMode: string,
    kind: GardenJoinRequestKind = "garden_membership"
  ) =>
    [
      "garden-join-requests",
      "self",
      chainId,
      garden.toLowerCase(),
      account.toLowerCase(),
      authMode,
      kind,
    ] as const,
} as const;
