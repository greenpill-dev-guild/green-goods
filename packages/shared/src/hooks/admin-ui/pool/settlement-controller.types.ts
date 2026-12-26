/**
 * The settlement controllers' contracts: one commitment's G$ payout and the module-wide switches.
 * Kept apart from `controller.types` so each file stays within the source-structure ceiling; that
 * file re-exports everything here, so callers keep importing from it.
 *
 * @module hooks/admin-ui/pool/settlement-controller.types
 */

import type {
  CommitmentSettlementChainState,
  SettlementChainAccount,
} from "../../../modules/commitment-pooling/data-settlement-chain";
import type { PaymentLine } from "../../../modules/commitment-pooling/settlement-payments";
import type {
  SettlementChainPlan,
  SettlementChainRow,
  SettlementEligibility,
  SettlementPayoutKind,
  SettlementWorkflow,
} from "../../../modules/commitment-pooling/settlement-workflow";
import type {
  CommitmentPoolingAvailability,
  HexString,
} from "../../../modules/commitment-pooling/types";
import type { Address } from "../../../types/domain";
import type { PoolFundingControllerView } from "./controller.types";

/** `proposed`: a Safe took it as a proposal, and it holds until the chain shows it ran. */
/** `still-confirming`: sent past its receipt limit, so it may still land and holds like a proposal. */
export type SettlementActPhase =
  | "signing"
  | "submitted"
  | "proposed"
  | "still-confirming"
  | "confirmed"
  | "failed";

export type SettlementActKind =
  | "pay"
  | "queue-funding"
  | "create-plan"
  | "finalize-plan"
  | "prepare-beneficiary"
  | "prepare-contributor"
  | "dispatch"
  | "retry"
  | "requeue"
  | "cancel"
  | "set-gardener-delivery";

/** The last settlement transaction a panel sent: wallet, confirmed or failed feedback. */
export interface SettlementActStatus {
  kind: SettlementActKind;
  phase: SettlementActPhase;
  hash?: HexString;
  error?: unknown;
}

export interface CommitmentSettlementActs {
  /** The rest of the payout in one call: plan, split, finalize, prepare and dispatch. */
  pay: () => Promise<HexString>;
  createPlan: () => Promise<HexString>;
  finalizePlan: () => Promise<HexString>;
  prepareBeneficiary: () => Promise<HexString>;
  prepareContributor: (contributor: Address) => Promise<HexString>;
  dispatch: (disbursementId: bigint) => Promise<HexString>;
  retry: (disbursementId: bigint) => Promise<HexString>;
  requeue: (disbursementId: bigint) => Promise<HexString>;
  /** The reason is pinned first; the chain stores its CID. */
  cancel: (disbursementId: bigint, reason: string) => Promise<HexString>;
}

export interface SettlementAuthority {
  /** Steward or owner of the garden that pays: may create, finalize and prepare. */
  isPayerSteward: boolean;
  /** Executor-garden steward or exact dispatcher: may dispatch and retry. */
  canDispatchOrRetry: boolean;
  /** Executor-garden steward only: may requeue and cancel. */
  canRequeueOrCancel: boolean;
  /** False while any role read is still in flight. */
  resolved: boolean;
}

export interface CommitmentSettlementController {
  chainId: number;
  commitmentId: bigint;
  viewer?: Address;
  isOnline: boolean;
  availability: CommitmentPoolingAvailability;
  eligibility: SettlementEligibility;
  kind: SettlementPayoutKind | null;
  payerGarden: Address | null;
  payerAccount: SettlementChainAccount | null;
  beneficiaryGarden: Address | null;
  beneficiaryAccount: SettlementChainAccount | null;
  declaredAmount: bigint | null;
  token: Address | null;
  chain: CommitmentSettlementChainState | null;
  chainRead: "ready" | "pending" | "failed";
  plan: SettlementChainPlan | null;
  rows: SettlementChainRow[];
  workflow: SettlementWorkflow;
  /** The payer garden's funding snapshot: caps, fee and peer readiness, Safe balance. */
  funding: PoolFundingControllerView;
  authority: SettlementAuthority;
  acts: CommitmentSettlementActs;
  /**
   * Whether the deployed module takes the whole payout as one call. Null until it has answered;
   * the step-by-step sequence stays until then.
   */
  payInOneCall: boolean | null;
  /** What a Pay would send now, one line per payout, for its review. */
  paymentLines: PaymentLine[];
  /**
   * What the steward pays in Arbitrum gas for a Pay. A passkey's payment is sponsored. `wei` is
   * null while unestimated; `unavailable` when the chain refused the estimate.
   */
  paymentFee: { sponsored: boolean; wei: bigint | null; unavailable: boolean };
  /** The Arbitrum transaction that sent a CCIP message, once the index has it. */
  messageTx: (messageId: HexString) => HexString | null;
  lastAct: SettlementActStatus | null;
  isActing: boolean;
  refetch: () => Promise<unknown>;
}

export interface SettlementOperationsController {
  chainId: number;
  viewer?: Address;
  availability: CommitmentPoolingAvailability;
  /** Null until the chain has answered. */
  gardenerDeliveryEnabled: boolean | null;
  sourcePaused: boolean | null;
  /** Payouts the module's cross-chain fee reserve can still send; null while that can't be told. */
  feeReservePayoutsLeft: number | null;
  /** The settlement module, where its fee reserve is topped up. */
  settlementModule: Address;
  owner: Address | null;
  isSettlementOwner: boolean;
  isProtocolTeam: boolean;
  /** Only the module owner may flip the gate; the chain enforces the same rule. */
  canConfigureDelivery: boolean;
  /** Owners and deployers see the card; everyone else does not. */
  showControl: boolean;
  isLoading: boolean;
  isError: boolean;
  isPending: boolean;
  lastAct: SettlementActStatus | null;
  setGardenerDelivery: (enabled: boolean) => Promise<HexString>;
  /** Re-read the switch and confirm a submitted request only when the chain matches it. */
  checkDeliveryStatus: () => Promise<void>;
  refetch: () => Promise<unknown>;
}
