/**
 * Type Exports - @green-goods/shared
 *
 * Organized by domain:
 *
 * DOMAIN ENTITIES (domain.ts):
 *   Garden, GardenCard, GardenAssessment - Garden-related types
 *   Action, ActionCard, WorkInput - Action configuration
 *   Work, WorkCard, WorkSubmission, WorkApproval - Work documentation
 *   GardenerCard - User profiles
 *
 * API RESPONSES:
 *   eas-responses.ts - Parsed EAS attestation data (EASWork, EASWorkApproval, etc.)
 *   indexer-responses.ts - Green Goods indexer responses (IndexerGarden, etc.)
 *
 * OFFLINE/QUEUE SYSTEM:
 *   job-queue.ts - Job queue, WorkDraftRecord, file serialization
 *   offline.ts - OfflineStatus, SyncMetrics, OfflineSettings
 *
 * INFRASTRUCTURE:
 *   auth.ts - AuthMode, BaseAuthContext, SmartAccountClientResolver
 *   contracts.ts - NetworkContracts, DeploymentParams
 *   blockchain.ts - ChainId, DeploymentConfig
 *
 * GENERATED (do not edit manually):
 *   green-goods.d.ts - Indexer GraphQL schema (gql.tada)
 *   eas.d.ts - EAS GraphQL schema (gql.tada)
 *
 * TYPE DECLARATIONS (*.d.ts):
 *   temporal.d.ts - Temporal API declarations
 */

export type { AuthMode, BaseAuthContext, SmartAccountClientResolver } from "./auth";
export type { ChainId, DeploymentConfig } from "./blockchain";
export {
  KARMA_REQUIRED_SYNC_VERSION,
  type KarmaIntegrationProjection,
  type KarmaIntegrationStatus,
  type KarmaIntegrationStatusName,
  type KarmaProjectionState,
} from "./karma";
export type {
  CreateGardenParams,
  DeploymentParams,
  MarketplaceContractAddresses,
  MarketplaceReadinessAvailable,
  MarketplaceReadinessField,
  MarketplaceReadinessState,
  MarketplaceReadinessUnavailable,
  NetworkContracts,
} from "./contracts";
export type {
  AllocateHypercertSupportParams,
  ConvictionAllocations,
  ConvictionProposal,
  ConvictionProposalStatus,
  ConvictionWeight,
  DeregisterHypercertParams,
  HypercertEntry,
  HypercertSignal,
  MemberPower,
  RegisterHypercertParams,
  SetConvictionStrategiesParams,
  SetDecayParams,
  SetPointsPerVoterParams,
  SetRoleHatIdsParams,
  VoterAllocation,
} from "./conviction";
export type {
  CampaignCookieJar,
  CampaignCookieJarCampaign,
  CampaignCookieJarMetadata,
  CampaignCookieJarStewardAggregation,
  CampaignCookieJarStewardPolicy,
  CampaignCookieJarStewardSource,
  CookieJarAccessType,
  CookieJarWithdrawalType,
  CookieJar,
  CookieJarDepositParams,
  CookieJarUpdateIntervalParams,
  CookieJarUpdateMaxWithdrawalParams,
  CookieJarWithdrawParams,
  CreateCampaignCookieJarParams,
  IndexedCampaignCookieJar,
} from "./cookie-jar";
export type {
  ActivityFilter,
  GardenActivityEvent,
  GardenDetailTab,
  GardenRange,
  RoleDirectoryEntry,
  TabAction,
  TabBadgeSeverity,
  TabBadgeState,
} from "./garden-detail";
export type {
  Action,
  ActionCard,
  ActionContentLocale,
  ActionInstructionConfig,
  ActionInstructionConfigV2,
  ActionInstructionInputTranslation,
  ActionInstructionTranslationData,
  ActionTranslationLocale,
  ActionTranslationMap,
  ActionTranslationRecord,
  ActionTranslationStatus,
  Address,
  AssessmentAttachment,
  AssessmentDraft,
  AssessmentWorkflowParams,
  ENSRegistrationData,
  Garden,
  GardenAssessment,
  GardenCard,
  GardenerCard,
  Link,
  SmartOutcome,
  Work,
  WorkApproval,
  WorkApprovalDraft,
  WorkCard,
  WorkDisplayStatus,
  WorkInput,
  WorkMetadata,
  WorkSubmission,
} from "./domain";
// Compatibility type aliases
// Prefer AssessmentWorkflowParams / WorkSubmission / WorkMetadata in new code.
export type { CreateAssessmentForm, WorkDraft, WorkMetadataV1 } from "./domain";
// Re-export enums (value exports, not type)
export {
  Capital,
  Confidence,
  CynefinPhase,
  DOMAIN_COLORS,
  Domain,
  VerificationMethod,
} from "./domain";
export type {
  EASAttestationRaw,
  EASAttestationsResponse,
  EASDecodedField,
  EASGardenAssessment,
  EASWork,
  EASWorkApproval,
} from "./eas-responses";
export type {
  AllocateYieldParams,
  GardenCommunity,
  GardenSignalPool,
  SetSplitRatioParams,
  SplitConfig,
  WeightSchemeConfig,
  YieldAllocation,
} from "./gardens-community";
export {
  DEFAULT_SPLIT_CONFIG,
  MIN_YIELD_THRESHOLD_USD,
  PoolType,
  WEIGHT_SCHEME_VALUES,
  WeightScheme,
} from "./gardens-community";
export type {
  ActionDomain,
  ActionType,
  AllowlistEntry,
  AttestationFilters,
  AttestationRef,
  CapitalType,
  CreateListingParams,
  CustomMetric,
  FractionTrade,
  GreenGoodsExtension,
  HypercertAllowlistClaim,
  HypercertAttestation,
  HypercertDraft,
  HypercertListing,
  HypercertMetadata,
  HypercertRecord,
  HypercertStatus,
  ListingStatus,
  MetricValue,
  OutcomeMetrics,
  PredefinedMetric,
  PropertyDefinition,
  RegisteredOrderView,
  ScopeDefinition,
  TimeframeDefinition,
  WorkApprovalNode,
} from "./hypercerts";
export { ACTION_DOMAINS, LISTING_DEFAULTS } from "./hypercerts";
export type {
  IndexerAction,
  IndexerActionsResponse,
  IndexerCommitmentPayoutPlan,
  IndexerCommitmentPayoutPlansResponse,
  IndexerCommitmentPayoutPlanStatus,
  IndexerCommitmentSettlementFlow,
  IndexerDisbursement,
  IndexerDisbursementKind,
  IndexerDisbursementsResponse,
  IndexerDisbursementState,
  IndexerGarden,
  IndexerGardener,
  IndexerGardenersResponse,
  IndexerGardensResponse,
} from "./indexer-responses";
export type {
  ApprovalJobPayload,
  CachedWork,
  DraftImage,
  DraftStep,
  Job,
  JobKind,
  JobKindMap,
  JobPayload,
  JobProcessor,
  JobQueueDBImage,
  QueueEvent,
  QueueStats,
  QueueSubscriber,
  SerializedFileData,
  WorkDraftRecord,
  WorkJobPayload,
} from "./job-queue";
export type {
  DuplicateCheckResult,
  OfflineCapabilities,
  OfflineSettings,
  OfflineStatus,
  SyncMetrics,
} from "./offline";
export type {
  DepositParams,
  EmergencyPauseParams,
  FunderAssetTotal,
  FunderLeaderboardEntry,
  FunderPosition,
  GardenVault,
  HarvestParams,
  VaultDeposit,
  VaultEvent,
  VaultEventType,
  VaultPreview,
  WithdrawParams,
} from "./vaults";
export type { GreenWillBadgeView } from "./greenwill";
