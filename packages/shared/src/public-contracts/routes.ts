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

export function buildPublicCommitmentImpactPath(chainId: number): string {
  return `/public/commitments/${encodeURIComponent(String(chainId))}/impact`;
}

export function buildPublicGardenImpactPath(
  chainId: number | string,
  gardenAddress: Address
): string {
  return `/public/gardens/${encodeURIComponent(String(chainId))}/${encodeURIComponent(gardenAddress)}/impact`;
}
