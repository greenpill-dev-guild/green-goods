import type { Address } from "viem";
import type { Domain } from "./domain";

/** The uploader's acceptance of the versioned terms and public-sharing rules. */
export interface WorkUploadConsent {
  policyVersion: string;
  uploaderAddress: Address;
  termsAcceptedAt: string;
  /** Messaging also records when the participant confirmed the exact report. */
  publicSharingAcceptedAt?: string;
  locale: "en" | "es" | "pt";
  permissionsConfirmed: true;
}

export interface ApproximateWorkLocation {
  lat: number;
  lng: number;
}

export interface WorkUploadCheckpoint {
  /** Exact published bytes and previews, retained across receipt recovery. No local URLs. */
  published?: {
    data: `0x${string}`;
    metadata: Record<string, unknown>;
    media: string[];
  };
  broadcast?: import("../modules/transactions/types").BroadcastReference;
  batchReference?: import("../modules/transactions/batch-types").BatchReference;
  /** Durable signing intent. A missing hash after interruption must not authorize another send. */
  broadcastPending?: boolean;
  /** When the intent was recorded, so an intent that never reached the chain can be resolved. */
  broadcastPendingAt?: string;
  /**
   * The chain's latest block time when the intent was recorded, in seconds.
   * Whatever this send did lands at or after it, and an earlier ask before it.
   */
  intentChainTime?: number;
  /**
   * The chain's latest block when the intent was recorded. Whatever this send
   * did lands in a later block, since that one was already sealed.
   */
  intentBlock?: bigint;
  /**
   * The chain's head block when a lost send was last found idle, its window
   * past: no tab held it, its account had nothing pending and its bundler
   * could not land it. Anything it sent before then landed by this block or
   * would still be pending, so it reads absent only once an indexer has
   * passed this block.
   */
  idleBlock?: bigint;
  /**
   * The nonce the recorded transaction used, read off the transaction while the
   * network held it, with the hash it was read for. Only this can show that
   * another transaction took its nonce: the account's next nonce read before
   * the prompt is a floor, since the wallet may know sends this network does not.
   */
  transactionNonce?: { hash: `0x${string}`; nonce: number };
  transactionReverted?: boolean;
  /**
   * The wallet saw this transaction replaced by a different call, so it can
   * never be included. What landed in its place is still unknown until the job
   * inspects it; unlike a Safe's own id, its absence then settles it.
   */
  transactionReplaced?: boolean;
  transactionHash?: `0x${string}`;
  /**
   * The wallet answered with a Safe proposal, so `transactionHash` is the Safe's own id and no
   * receipt follows it: the send waits for the Safe's signers, and a screen says so (PRD-1564).
   * It changes nothing about how the send is settled.
   */
  awaiting?: "safe-signers";
  submittedAt: string;
  files: Record<string, { attachmentId: string; contentHash: string; cid: string }>;
  /**
   * The content hash of every file the work publishes, audio included, so identical files
   * repeat. Absent until an upload has read the files, and on checkpoints saved before it.
   */
  expectedHashes?: string[];
  metadata?: { contentHash: string; cid: string };
}

/**
 * Work metadata v2 — generic, domain-aware.
 * Stored as JSON on IPFS, CID referenced in EAS attestation.
 */
export interface WorkMetadata {
  uploadConsent?: WorkUploadConsent;
  /** The photos and videos, one per CID in the attestation's media list. */
  attachments?: Array<{ cid: string; type: string }>;
  /** The documents, published beside the media list; read with `readPublishedWorkDocuments`. */
  documents?: Array<{ cid: string; type: string; name: string; size: number }>;
  schemaVersion: "work_metadata_v2";
  domain: Domain;
  actionSlug: string;
  timeSpentMinutes: number;
  details: Record<string, unknown>;
  tags?: string[];
  audioNoteCids?: string[];
  clientWorkId: string;
  submittedAt: string;
  /** Optional GPS location (coarse, user-triggered) */
  location?: ApproximateWorkLocation | null;
}

/**
 * Work metadata v1 — old shape for legacy works.
 * Kept for backward compatibility with existing attestations.
 */
export interface WorkMetadataV1 {
  clientWorkId?: string;
  plantCount: number;
  plantSelection: string[];
  timeSpentMinutes?: number;
}
