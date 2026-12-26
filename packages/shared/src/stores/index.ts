// Stores — EXPLICIT EXPORTS for tree-shaking

export { useStaleGardenGuard } from "../hooks/admin-ui/useStaleGardenGuard";

export type { AdminState, Garden, TransactionInfo, TransactionStatus } from "./useAdminStore";
export {
  ADMIN_GARDEN_PREFERENCES_STORAGE_KEY,
  getAdminGardenScopeKey,
  useAdminStore,
} from "./useAdminStore";
export type {
  CreateAssessmentFormState,
  CreateAssessmentStore,
} from "./useCreateAssessmentStore";
export {
  createEmptyAssessmentForm,
  resetCreateAssessmentStore,
  useCreateAssessmentStore,
} from "./useCreateAssessmentStore";
// Commitment Composer Draft Store
export type {
  CommitmentComposerDraft,
  CommitmentComposerDraftStore,
} from "./useCommitmentComposerDraftStore";
export {
  COMMITMENT_COMPOSER_DRAFT_STORAGE_KEY,
  commitmentComposerDraftKey,
  useCommitmentComposerDraftStore,
} from "./useCommitmentComposerDraftStore";
// Commitment Proof Draft Store
export type {
  CommitmentProofDraft,
  CommitmentProofDraftStore,
} from "./useCommitmentProofDraftStore";
export {
  COMMITMENT_PROOF_DRAFT_STORAGE_KEY,
  commitmentProofDraftKey,
  useCommitmentProofDraftStore,
} from "./useCommitmentProofDraftStore";
export type {
  CreateGardenFormState,
  CreateGardenStep,
  CreateGardenStore,
} from "./useCreateGardenStore";
export {
  createEmptyGardenForm,
  isValidAddress,
  resetCreateGardenStore,
  useCreateGardenStore,
} from "./useCreateGardenStore";
// Garden State Store (per-garden UI state — Phase 2)
export type {
  GardenState,
  GardenStateStore,
  GardenWorkspaceKey,
  GardenWorkspaceState,
} from "./useGardenStateStore";
export {
  ALL_GARDENS_KEY,
  GARDEN_STATE_STORAGE_KEY,
  useGardenStateStore,
} from "./useGardenStateStore";
export type {
  HypercertWizardStore,
  MintingState,
  MintingStatus,
} from "./useHypercertWizardStore";
export {
  HYPERCERT_MINTING_IN_PROGRESS_STATUSES,
  isHypercertMintingInProgress,
  useHypercertWizardStore,
} from "./useHypercertWizardStore";
export type {
  SheetOrchestratorState,
  ViewSheetState,
} from "./useSheetOrchestratorStore";
export {
  SHEET_STATE_STORAGE_KEY,
  useSheetOrchestratorStore,
} from "./useSheetOrchestratorStore";
export {
  type UIState,
  useUIStore,
  type WorkDashboardPendingFilter,
  type WorkDashboardTab,
} from "./useUIStore";
export type { WorkDraftState, WorkFlowState } from "./useWorkFlowStore";
export { useWorkFlowStore } from "./useWorkFlowStore";
export { WorkTab } from "./workFlowTypes";
