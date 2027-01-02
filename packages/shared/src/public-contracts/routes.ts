import type { Address } from "./core";

export const PUBLIC_AGENT_ROUTES = {
  stewardReflection: "/public/steward-reflections",
  subscribe: "/public/subscribe",
  fundingIntents: "/public/funding-intents",
  fundingIntentProof: "/public/funding-intents/proof",
  fundingIntentReceipt: "/public/funding-intents/:id",
  gardenImpact: "/public/gardens/:chainId/:gardenAddress/impact",
  commitmentImpact: "/public/commitments/:chainId/impact",
  uploadSign: "/api/uploads/sign",
  commitmentMetadataBackup: "/api/uploads/commitment-metadata/backup",
  passkeyDirectory: "/public/passkeys/rpc",
  /** Single-use Shield sessions for email accounts' automatic recovery. */
  openfortRecoverySession: "/public/auth/openfort/recovery-session",
  /** A steward adding someone by email: the account the email signs in with. */
  memberEmailAccount: "/public/member-emails/account",
  /** The notice a person gets once a steward's add by email has landed. */
  memberEmailNotice: "/public/member-emails/notice",
  /** The emails a garden's stewards may see beside its members. */
  memberEmailRead: "/public/member-emails/read",
  thirdwebWebhook: "/webhooks/thirdweb",
} as const;

/**
 * Every garden join-request route. The Agent registers these templates and the browser transport
 * fills them through the builders below, so neither side writes a path of its own.
 */
export const GARDEN_JOIN_REQUEST_ROUTES = {
  /** Registered even when the service is off, so a browser can ask before it offers a request. */
  availability: "/public/features/garden-join-requests",
  collection: "/public/gardens/:garden/join-requests",
  count: "/public/gardens/:garden/join-requests/count",
  mine: "/public/gardens/:garden/join-requests/me",
  resolve: "/public/gardens/:garden/join-requests/:requestId/resolve",
  /** Names no garden: the grant it issues reads any garden the account stewards. */
  stewardGrant: "/public/join-requests/steward-grant",
} as const;

/** The path of a join-request route that names only a garden. */
export function buildGardenJoinRequestPath(
  route: "collection" | "count" | "mine",
  gardenAddress: Address
): string {
  return GARDEN_JOIN_REQUEST_ROUTES[route].replace(
    ":garden",
    encodeURIComponent(gardenAddress.toLowerCase())
  );
}

/** The path that answers one join request. The request ID is encoded and keeps its case. */
export function buildGardenJoinRequestResolvePath(
  gardenAddress: Address,
  requestId: string
): string {
  return GARDEN_JOIN_REQUEST_ROUTES.resolve
    .replace(":garden", encodeURIComponent(gardenAddress.toLowerCase()))
    .replace(":requestId", encodeURIComponent(requestId));
}

export function buildPublicCommitmentImpactPath(chainId: number): string {
  return `/public/commitments/${encodeURIComponent(String(chainId))}/impact`;
}

export function buildPublicGardenImpactPath(
  chainId: number | string,
  gardenAddress: Address
): string {
  return `/public/gardens/${encodeURIComponent(String(chainId))}/${encodeURIComponent(gardenAddress)}/impact`;
}
