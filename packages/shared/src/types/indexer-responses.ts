/**
 * Green Goods Indexer GraphQL Response Types
 *
 * Type definitions for the Green Goods indexer (Envio) GraphQL API responses.
 * Import these explicitly instead of relying on global declarations.
 *
 * @example
 * ```typescript
 * import type { IndexerGarden, IndexerGardensResponse } from '@green-goods/shared';
 * ```
 */

import type { Address } from "./domain";

export type IndexerDisbursementKind =
  | "CONTRIBUTOR_CONSIDERATION"
  | "FUNDING"
  | "LOAN_PRINCIPAL"
  | "GARDEN_BENEFICIARY"
  | "UNKNOWN";

export type IndexerCommitmentSettlementFlow =
  | "INTERNAL"
  | "PROTOCOL_TO_GARDEN"
  | "GARDEN_TO_PROTOCOL"
  | "GARDEN_TO_GARDEN"
  | "UNKNOWN";

export type IndexerCommitmentPayoutPlanStatus =
  | "DRAFT"
  | "PENDING"
  | "PARTIAL"
  | "COMPLETE"
  | "FAILED";

export interface IndexerCommitmentPayoutPlan {
  id: string;
  chainId: number;
  payoutPlanId: string | bigint;
  commitmentId: string | bigint;
  commitmentEntityId: string;
  providerGarden: Address;
  providerGardenId: string;
  payerGarden: Address;
  payerGardenId: string;
  settlementFlow: IndexerCommitmentSettlementFlow;
  source: Address;
  token: Address;
  payoutKind: IndexerDisbursementKind;
  declaredAmount: string | bigint;
  gardenRetainedAmount: string | bigint;
  contributorPayoutTotal: string | bigint;
  beneficiaryGarden: Address | null;
  beneficiaryGardenId: string | null;
  beneficiaryRecipient: Address | null;
  beneficiaryAmount: string | bigint;
  beneficiaryDisbursementId: string | bigint | null;
  beneficiaryDisbursementEntityId: string | null;
  recognitionContributorCount: number;
  payablePayoutCount: number;
  preparedPayoutCount: number;
  confirmedPayoutCount: number;
  failedPayoutCount: number;
  cancelledPayoutCount: number;
  recognitionSnapshotHash: string;
  paymentSnapshotHash: string;
  paymentSnapshotVersion: number;
  latestEditReasonCID: string | null;
  finalized: boolean;
  status: IndexerCommitmentPayoutPlanStatus;
  disbursementEntityIds: string[];
  createdBy: Address;
  createdAt: number;
  finalizedAt: number | null;
  updatedAt: number;
}

export interface IndexerCommitmentPayoutPlansResponse {
  CommitmentPayoutPlan: IndexerCommitmentPayoutPlan[];
}
