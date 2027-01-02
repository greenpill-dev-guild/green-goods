import { WEEKLY_STEWARD_PILOT } from "@green-goods/shared/public-contracts/steward-pilot";
import { derivePublicGardenSlug } from "@green-goods/shared/public-contracts/garden-slug";
import type {
  CampaignCookieJarCampaign,
  CampaignCookieJarMetadata,
  CreateCampaignCookieJarParams,
} from "@green-goods/shared/types/cookie-jar";
import type { Address, Garden } from "@green-goods/shared/types/domain";
import { normalizeCampaignMetadataUrl } from "@green-goods/shared/utils/cookie-jar-campaign";

const PUBLIC_COOKIE_BASE_URL = "https://greengoods.app/cookies";

export interface CampaignCookieJarCreateResult {
  hash: string;
  jarAddress?: Address;
}

export function filterCampaignCookieJarGardens<
  T extends Pick<Garden, "id" | "name" | "tokenAddress">,
>(gardens: readonly T[], search: string) {
  const query = search.trim().toLowerCase();
  if (!query) return [...gardens];

  return gardens.filter(
    (garden) =>
      garden.name.toLowerCase().includes(query) ||
      derivePublicGardenSlug(garden.name, garden.id).includes(query) ||
      garden.id.toLowerCase().includes(query) ||
      garden.tokenAddress.toLowerCase().includes(query)
  );
}

export function orderCampaignCookieJarGardensForSelection<
  T extends Pick<Garden, "id" | "name" | "tokenAddress">,
>(gardens: readonly T[], selectedGardenIds: readonly string[], search: string) {
  const selectedKeys = new Set(selectedGardenIds.map((id) => id.toLowerCase()));
  const filteredGardens = filterCampaignCookieJarGardens(gardens, search);
  const filteredKeys = new Set(filteredGardens.map((garden) => garden.id.toLowerCase()));
  const pinnedSelectedGardens = gardens.filter((garden) =>
    selectedKeys.has(garden.id.toLowerCase())
  );
  const unselectedFilteredGardens = filteredGardens.filter(
    (garden) => !selectedKeys.has(garden.id.toLowerCase())
  );

  return [
    ...pinnedSelectedGardens,
    ...unselectedFilteredGardens.filter((garden) => filteredKeys.has(garden.id.toLowerCase())),
  ];
}

export function filterCampaignCookieJarCampaigns(
  campaigns: readonly CampaignCookieJarCampaign[],
  search: string
): CampaignCookieJarCampaign[] {
  const query = search.trim().toLowerCase();
  if (!query) return [...campaigns];

  return campaigns.filter((campaign) => {
    const metadata = campaign.metadata;
    return [
      campaign.title,
      campaign.label,
      campaign.slug,
      campaign.address,
      metadata?.description,
      metadata?.externalUrl,
    ]
      .filter((value): value is string => Boolean(value))
      .some((value) => value.toLowerCase().includes(query));
  });
}

export function resolveCampaignCookieJarCreateFollowUp(
  result: CampaignCookieJarCreateResult
): { kind: "ready"; jarAddress: Address } | { kind: "pending"; hash: string } {
  if (result.jarAddress) {
    return { kind: "ready", jarAddress: result.jarAddress };
  }
  return { kind: "pending", hash: result.hash };
}

export function canSyncCampaignCookieJarAllowlist(params: {
  jarAddress?: Address;
  isJarOwner: boolean;
  invalidAddressCount: number;
  grantCount: number;
  revokeCount: number;
  metadataChanged?: boolean;
  canUpdateMetadata?: boolean;
  metadataUrlsValid?: boolean;
  /** The description is within the limit the metadata builder refuses past. */
  metadataDescriptionFits?: boolean;
  /** An earlier sync of this jar has an unknown outcome, or its read has not finished. */
  earlierSyncInDoubt?: boolean;
}): boolean {
  const hasAllowlistDiff = params.grantCount > 0 || params.revokeCount > 0;
  const hasMetadataRefresh = Boolean(params.metadataChanged && params.canUpdateMetadata);

  return (
    Boolean(params.jarAddress && params.isJarOwner) &&
    !params.earlierSyncInDoubt &&
    params.invalidAddressCount === 0 &&
    (params.metadataUrlsValid ?? true) &&
    (params.metadataDescriptionFits ?? true) &&
    (hasAllowlistDiff || hasMetadataRefresh)
  );
}

export function isUsableCampaignCookieJarTokenDecimals(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

export function isValidCampaignCookieJarMetadataUrl(value: string): boolean {
  return !value.trim() || Boolean(normalizeCampaignMetadataUrl(value));
}

export function deriveCampaignCookieJarSlug(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "campaign-cookie-jar"
  );
}

export function getCampaignCookieJarPublicUrl(value: string): string {
  return `${PUBLIC_COOKIE_BASE_URL}?campaign=${deriveCampaignCookieJarSlug(value)}`;
}

export type CampaignCookieJarClaimSchedule = "one-time" | "recurring" | "weekly";

export function buildCampaignCookieJarCreatePayload(params: {
  factoryAddress: Address;
  campaignTitle: string;
  campaignDescription?: string;
  campaignImage?: string;
  campaignExternalUrl?: string;
  tokenAddress: Address;
  jarOwner: Address;
  allowlist: Address[];
  sourceGardens: Address[];
  extraAllowlist: Address[];
  claimAmount: bigint;
  claimSchedule: CampaignCookieJarClaimSchedule;
}): CreateCampaignCookieJarParams {
  const weekly = params.claimSchedule === "weekly";
  const recurring = params.claimSchedule === "recurring";
  return {
    ...(weekly ? { operatorPolicy: "weekly-stewards" as const } : {}),
    factoryAddress: params.factoryAddress,
    title: params.campaignTitle,
    slug: deriveCampaignCookieJarSlug(params.campaignTitle),
    description: params.campaignDescription,
    image: params.campaignImage,
    externalUrl: params.campaignExternalUrl,
    tokenAddress: params.tokenAddress,
    jarOwner: params.jarOwner,
    allowlist: params.allowlist,
    sourceGardens: params.sourceGardens,
    extraAllowlist: params.extraAllowlist,
    fixedAmount: recurring ? 0n : params.claimAmount,
    maxWithdrawal: params.claimAmount,
    withdrawalInterval: weekly ? WEEKLY_STEWARD_PILOT.interval : recurring ? 30n * 86_400n : 0n,
    minDeposit: 0n,
    oneTimeWithdrawal: !recurring && !weekly,
    strictPurpose: true,
    withdrawalType: recurring ? "variable" : "fixed",
  };
}

function resolveCampaignMetadata(
  campaign: Pick<CampaignCookieJarCampaign, "metadata">,
  currentMetadata?: CampaignCookieJarMetadata | null
): CampaignCookieJarMetadata | null {
  return currentMetadata ?? campaign.metadata ?? null;
}

export function resolveCampaignCookieJarManageDraft(
  campaign: Pick<CampaignCookieJarCampaign, "address" | "metadata">,
  currentMetadata?: CampaignCookieJarMetadata | null
): {
  jarAddress: Address;
  description: string;
  image: string;
  externalUrl: string;
  selectedGardenIds: Address[];
  extraAddresses: string;
} {
  const metadata = resolveCampaignMetadata(campaign, currentMetadata);
  return {
    jarAddress: campaign.address,
    description: metadata?.description ?? "",
    image: metadata?.image ?? "",
    externalUrl: metadata?.externalUrl ?? "",
    selectedGardenIds: metadata?.sourceGardens ?? [],
    extraAddresses: metadata?.extraAllowlist.join("\n") ?? "",
  };
}

export function canCreateCampaignCookieJar(params: {
  factoryAddress?: Address;
  tokenAddress?: Address | null;
  tokenDecimalsConfirmed: boolean;
  jarOwner?: Address | null;
  campaignTitle: string;
  hasValidClaimConfig: boolean;
  allowlistCount: number;
  invalidAddressCount: number;
  metadataUrlsValid?: boolean;
  isProtocolTeam: boolean;
}): boolean {
  return (
    Boolean(
      params.factoryAddress &&
        params.tokenAddress &&
        params.tokenDecimalsConfirmed &&
        params.jarOwner &&
        params.campaignTitle.trim() &&
        params.hasValidClaimConfig &&
        params.allowlistCount > 0 &&
        (params.metadataUrlsValid ?? true) &&
        params.isProtocolTeam
    ) && params.invalidAddressCount === 0
  );
}
