import type { Address, Garden } from "@green-goods/shared/types/domain";
import type {
  CampaignCookieJarPayoutAsset,
  CampaignCookieJarPayoutAssetId,
} from "@green-goods/shared/utils/cookie-jar-campaign";
import type { IntlShape } from "react-intl";
import type { CampaignCookieJarClaimSchedule } from "../../campaignCookieJarPanel.model";

/** What each step of the Create Cookie Jar flow reads and edits. */
export interface CampaignCookieJarCreateFormProps {
  formatMessage: IntlShape["formatMessage"];
  moduleConfigured: boolean;
  isProtocolTeam: boolean;
  roleLoading: boolean;
  createPending: boolean;
  gardensLoading: boolean;
  factoryLoading: boolean;
  payoutAssets: readonly CampaignCookieJarPayoutAsset[];
  defaultPayoutAsset: CampaignCookieJarPayoutAsset | undefined;
  selectedAssetId: CampaignCookieJarPayoutAssetId | "custom";
  setSelectedAssetId: (value: CampaignCookieJarPayoutAssetId | "custom") => void;
  campaignTitle: string;
  setCampaignTitle: (value: string) => void;
  campaignDescription: string;
  setCampaignDescription: (value: string) => void;
  campaignImage: string;
  setCampaignImage: (value: string) => void;
  campaignImageFile: File | null;
  setCampaignImageFile: (value: File | null) => void;
  publicCampaignUrl: string;
  claimAmount: string;
  setClaimAmount: (value: string) => void;
  weeklyAvailable?: boolean;
  claimSchedule: CampaignCookieJarClaimSchedule;
  setClaimSchedule: (value: CampaignCookieJarClaimSchedule) => void;
  tokenSymbol: string;
  gardens: readonly Garden[];
  selectedGardenIds: readonly string[];
  toggleGarden: (id: string) => void;
  selectGardens: (ids: string[]) => void;
  clearGardens: () => void;
  gardenSearch: string;
  setGardenSearch: (value: string) => void;
  aggregation: {
    allowlist: readonly string[];
    sources: readonly unknown[];
    missingStewardGardens: readonly unknown[];
    invalidAddresses: readonly string[];
  };
  advancedOpen: boolean;
  setAdvancedOpen: (value: boolean) => void;
  customTokenAddress: string;
  setCustomTokenAddress: (value: string) => void;
  normalizedCustomTokenAddress: Address | null;
  customTokenLoading: boolean;
  customTokenError: boolean;
  tokenDecimals: number;
  jarOwner: string;
  setJarOwner: (value: string) => void;
  normalizedJarOwner: string | null;
  extraAddresses: string;
  setExtraAddresses: (value: string) => void;
  payoutLabel: string | null;
  canCreate: boolean;
}
