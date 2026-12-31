import type { Hex } from "viem";
import type { Address, WorkUploadConsent } from "../../types/domain";
import type { CommitmentVisitRecord } from "./evidence";
import type { CommitmentMetadataV1 } from "./metadata";
import type { CommitmentCycleRecord } from "./types-core";

export const COMMITMENT_JOB_KINDS = [
  "commitmentSeries",
  "commitment",
  "claim",
  "evidence",
  "workLink",
  "confirmation",
] as const;

export type CommitmentJobKind = (typeof COMMITMENT_JOB_KINDS)[number];

export interface CommitmentSeriesJobPayload {
  clientSeriesId: string;
  creationRequestKey: Hex;
  poolId: bigint;
  gardenAddress: Address;
  metadataCID: string;
}

export interface CommitmentRequirementInput {
  actionUID: bigint;
  requiredCount: number;
}

/** The module's `ConsiderationRail` ordinals, as `DeclaredConsiderationInput.rail` carries them. */
export const CONSIDERATION_RAIL_ORDINAL = {
  NONE: 0,
  ARBITRUM_EXTERNAL: 1,
  CELO_SETTLEMENT: 2,
} as const;

export interface DeclaredConsiderationInput {
  rail: number;
  source: Address;
  token: Address;
  amount: bigint;
}

export interface CommitmentCreationPayload {
  clientCommitmentId: string;
  creationRequestKey: Hex;
  poolId: bigint;
  cycleId: bigint;
  commitmentSeriesId: bigint;
  commitmentSeriesClientId?: string;
  direction: number;
  commitmentType: number;
  claimType: number;
  claimMode: number;
  contributorPolicy: number;
  onBehalfOf: Address;
  domainTags: readonly number[];
  requirements: readonly CommitmentRequirementInput[];
  unitLabel: string;
  targetUnits: bigint;
  requiresAssessment: boolean;
  dueDate: bigint;
  metadataCID: string;
  /**
   * The words to publish, carried instead of a CID when the commitment was
   * composed offline. The executor uploads this and fills `metadataCID` before
   * the payload is hashed or sent, the same way work uploads its media at send
   * time rather than at compose time. Content addressing makes that repeatable:
   * a retry re-uploads identical bytes and gets the identical CID back.
   */
  metadata?: CommitmentMetadataV1;
  needUID: Hex;
  counterCommitmentId: bigint;
  confirmers: readonly Address[];
  confirmationThreshold: number;
  protocolFallbackEnabled: boolean;
  consideration: DeclaredConsiderationInput;
  declaredUnitValue: bigint;
  declaredValueBasis: string;
  gardenAddress: Address;
}

/**
 * Carried by every act that a garden hat gates.
 *
 * The executor runs its membership preflight on `gardenAddress` before the
 * first send, so an account still waiting for its hat waits
 * (`membership-unavailable`) instead of spending retries on a revert. It is not
 * part of the job's identity: jobs persisted before 2026-08-21 carry no
 * `gardenAddress` and still send the way they were queued, and an old and a
 * new record of the same act dedupe as one.
 */
export interface MembershipGatedJobPayload {
  gardenAddress: Address;
  /**
   * True when the chain authorizes this act by identity rather than by hat: a
   * confirmer named on the commitment (setConfirmerRule), or with nobody named
   * the Request's creator or the person who took up the Offer, confirms without
   * any garden role, because isOrdinaryConfirmer checks the account, not Hats.
   * The preflight then stays out of the way; the contract is the only gate.
   */
  membershipNotRequired?: boolean;
}

export interface ClaimJobPayload extends MembershipGatedJobPayload {
  commitmentId: bigint;
  kind: number;
  gardenContext: Address;
}

/**
 * Proof, as composed in the field. The document and its media ride the job
 * until the phone is online; the executor uploads them, pins the document and
 * writes `cid` back before `attachEvidence` is called. A record queued before
 * this shape may carry only `cid`. Unsent proof requires current upload consent.
 */
export interface EvidenceJobPayload extends MembershipGatedJobPayload {
  /** Stable per composition, so a retry behind the same button is one job. */
  clientEvidenceId: string;
  commitmentId: bigint;
  /** Absent until the executor publishes the document; required at send. */
  cid?: string;
  creditedContributors: readonly Address[];
  /** Older queued proofs receive this on retry, before they can publish. */
  uploadConsent?: WorkUploadConsent;
  note?: string;
  links?: readonly string[];
  /** Persisted by the queue store the way work media is; read back at send. */
  media?: File[];
  audioNotes?: File[];
  /** A hub day's visit report, pinned in the evidence document beside the note and photos. */
  visit?: CommitmentVisitRecord;
}

interface WorkLinkJobPayloadBase extends MembershipGatedJobPayload {
  clientOperationId: string;
  commitmentId: bigint;
  requirementIndex: number;
  operationKey: Hex;
}

/** Legacy resolved records remain valid; new dependent links carry clientWorkId until indexed. */
export type WorkLinkJobPayload = WorkLinkJobPayloadBase &
  (
    | { workUID: Hex; clientWorkId?: never; sourceWorkJobId?: never; resolvedWorkUID?: never }
    | {
        workUID?: never;
        clientWorkId: string;
        sourceWorkJobId?: string;
        /** Cached immediately after exact resolution so retries never change identity. */
        resolvedWorkUID?: Hex;
      }
  );

export type ConfirmationJobPayload =
  | ({
      action: "submit";
      commitmentId: bigint;
      /**
       * Add and Send: the evidence job of the proof this send goes after. It is
       * queued with that proof, so it outlives the screen that asked for it (an
       * offline add, a reload, a try the queue repeats), and it waits until the
       * proof has landed.
       */
      afterEvidenceJobId?: string;
    } & MembershipGatedJobPayload)
  | ({ action: "confirm"; commitmentId: bigint } & MembershipGatedJobPayload);

export interface CommitmentJobPayloadMap {
  commitmentSeries: CommitmentSeriesJobPayload;
  commitment: CommitmentCreationPayload;
  claim: ClaimJobPayload;
  evidence: EvidenceJobPayload;
  workLink: WorkLinkJobPayload;
  confirmation: ConfirmationJobPayload;
}

export interface CommitmentJob<K extends CommitmentJobKind = CommitmentJobKind> {
  id: string;
  kind: K;
  payload: CommitmentJobPayloadMap[K];
  chainId: number;
  moduleAddress: Address;
  userAddress: Address;
  submittedTxHash?: Hex;
  /** The queue holds a send of it that may still land, so it is looked for and never sent again. */
  sendOnRecord?: boolean;
}

/**
 * Why the queue refuses a promise before its first send: an action it names has closed, or its
 * season or campaign has ended (creation-standing).
 */
export const CREATION_REFUSALS = ["action-closed", "cycle-ended"] as const;

export type CreationRefusal = (typeof CREATION_REFUSALS)[number];

export type CommitmentJobExecutionResult =
  | { status: "recovered"; entityId?: bigint }
  | { status: "sent"; txHash: Hex }
  | {
      status: "waiting";
      reason:
        | "group-deadline-passed"
        | "settlement-unavailable"
        | "series-not-materialized"
        | "membership-unavailable"
        | "pending-first-send"
        | "evidence-unpublished"
        | "windows-unavailable"
        | "work-not-indexed";
    }
  /** The chain can no longer keep this promise, so it is never sent: sending again cannot help. */
  | { status: "refused"; reason: CreationRefusal }
  | {
      status: "identity-conflict";
      reason:
        | "series-payload-mismatch"
        | "invalid-confirmation-action"
        | "commitment-payload-mismatch"
        | "work-link-payload-mismatch"
        | "work-identity-conflict"
        | "source-work-terminal"
        | "membership-lost"
        | "commitment-frozen"
        | "commitment-terminal";
    };

export interface CommitmentJobExecutionDependencies {
  readSeriesId(holder: Address, key: Hex): Promise<bigint>;
  readSeries(seriesId: bigint): Promise<{
    poolId: bigint;
    createdBy: Address;
    metadataCID: string;
    creationPayloadHash: Hex;
  }>;
  readPoolGarden(poolId: bigint): Promise<Address>;
  readCommitmentId(creator: Address, key: Hex): Promise<bigint>;
  readCommitment(
    commitmentId: bigint
  ): Promise<{ creationPayloadHash: Hex; poolId: bigint; creator: Address }>;
  readWorkLinkPayloadHash(caller: Address, key: Hex): Promise<Hex>;
  readWorkLinkCommitmentState?(commitmentId: bigint): Promise<{
    state: number;
    contributorsFrozen: boolean;
  }>;
  /** Whether this CID is already attached, so a re-send after a lost receipt recovers. */
  readEvidenceAttached?(commitmentId: bigint, cid: string): Promise<boolean>;
  resolveSeriesId?(clientSeriesId: string): Promise<bigint | null>;
  /**
   * Whether this garden's settlement account is active, null when it can't be
   * read. A reward promise is held unless this says true: absent means no.
   */
  readSettlementAccountActive?(garden: Address): Promise<boolean | null>;
  /**
   * An action's window as the registry holds it, in Unix seconds. An action the registry doesn't
   * hold reads as zeros, so as closed.
   */
  readActionWindow(actionUID: bigint): Promise<{ startTime: bigint; endTime: bigint }>;
  /** A season's or campaign's state and last second, as the module holds them. */
  readCycleWindow(cycleId: bigint): Promise<Pick<CommitmentCycleRecord, "state" | "endTime">>;
  /** The chain's latest block and its time in seconds. Without it a promise's windows can't be read. */
  readChainHead?(): Promise<{ number: bigint; timestamp: number }>;
  hasMembership?(garden: Address, account: Address): Promise<boolean | null>;
  send(input: {
    kind: CommitmentJobKind;
    payload: CommitmentJobPayloadMap[CommitmentJobKind];
    chainId: number;
    moduleAddress: Address;
  }): Promise<Hex>;
}
