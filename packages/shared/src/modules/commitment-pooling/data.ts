import { greenGoodsIndexer } from "../data/graphql-client";
import { demoAware } from "./demo/demo-gate";
import { createCommitmentPoolingReadRepository } from "./read-repository";

export {
  createCommitmentPoolingReadRepository,
  type CommitmentPoolingReadRepository,
} from "./read-repository";

const defaultRepository = createCommitmentPoolingReadRepository(greenGoodsIndexer);

export {
  getLinkedWorkUIDs,
  getViewerConfirmedCommitmentIds,
  mapClaim,
  mapCommitmentsWithCycleState,
  mapWorkAttribution,
  rowsByIds,
} from "./data-commitments";
export * from "./data-credit";
export * from "./data-lineage";
export * from "./data-public-pools";
export * from "./data-pool-funding";
export * from "./data-series";
export * from "./data-settlement";
export * from "./data-gardener-settlement";

// The reads the member's screens depend on answer from the demo world in dev
// with `?mockPooling=1`; everywhere else they are the real readers unchanged.
export const getCommitments = demoAware("getCommitments", defaultRepository.getCommitments);
export const getCommitmentDetail = demoAware(
  "getCommitmentDetail",
  defaultRepository.getCommitmentDetail
);
export const getCommitmentClaimRequests = demoAware(
  "getCommitmentClaimRequests",
  defaultRepository.getCommitmentClaimRequests
);
export const getCommitmentWorkAttributionsByWork = demoAware(
  "getCommitmentWorkAttributionsByWork",
  defaultRepository.getCommitmentWorkAttributionsByWork
);
export const getCommitmentPools = demoAware(
  "getCommitmentPools",
  defaultRepository.getCommitmentPools
);
export const getCommitmentPoolDetail = demoAware(
  "getCommitmentPoolDetail",
  defaultRepository.getCommitmentPoolDetail
);
export const getCommitmentCycles = demoAware(
  "getCommitmentCycles",
  defaultRepository.getCommitmentCycles
);
export const getCommitmentCycleDetail = demoAware(
  "getCommitmentCycleDetail",
  defaultRepository.getCommitmentCycleDetail
);
// A promise's activity has fixtures only for the demo's withdrawn promises, so their pages can show
// who withdrew them and why. Member history and the steward console reads have none; the console
// is a steward surface, not one of the member screens `?mockPooling=1` stands in for.
export const getCommitmentActivity = demoAware(
  "getCommitmentActivity",
  defaultRepository.getCommitmentActivity
);
export const getPoolMemberHistory = defaultRepository.getPoolMemberHistory;
export const getPoolClaimRequests = defaultRepository.getPoolClaimRequests;
export { getMemberPendingClaimRequests, getOpenVoucherBookingIds } from "./data-member-bookings";
export const getFallbackConfirmationCandidates =
  defaultRepository.getFallbackConfirmationCandidates;
