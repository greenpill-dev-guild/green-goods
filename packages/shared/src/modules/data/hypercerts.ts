// Re-export facade — preserves original import paths for consumers

export {
  getHypercertFromSdkApi,
  hydrateHypercertMetadata,
  hydrateHypercertRecords,
  getGardenHypercerts,
  getHypercertById,
} from "./hypercerts-fetch";

export {
  getApprovedAttestations,
  getWorkActionDomains,
  checkAttestationsBundled,
} from "./hypercerts-attestations";

export {
  extractWorkMetadata,
  type AssessmentMetadataPrefill,
  prefillMetadataFromAssessment,
} from "./hypercerts-metadata";

export {
  domainToActionDomain,
  applyAttestationFilters,
  filterAttestationsByAssessment,
} from "./hypercerts-filters";

export {
  createHypercertRepository,
  type HypercertDocuments,
  type HypercertEas,
  type HypercertIndexer,
  type HypercertRepository,
  hypercertRepository,
  type HypercertRepositoryDependencies,
  type HypercertSdk,
} from "./hypercerts-repository";
