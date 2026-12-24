import { BaseError, ContractFunctionRevertedError, type Hex } from "viem";
import type { Address } from "../../types/domain";
import type { Job } from "../../types/job-queue";
import { CommitmentPoolingModuleABI, getNetworkContracts } from "../../utils/blockchain/contracts";
import { logger } from "../app/logger";
import { readCreationStanding } from "../commitment-pooling/creation-standing";
import { isDemoPoolingActive } from "../commitment-pooling/demo/demo-mode";
import { EarnedRewardWaiting } from "../commitment-pooling/earned-agreement-error";
import {
  type ClaimJobPayload,
  type CommitmentCreationPayload,
  type CommitmentSeriesJobPayload,
  commitmentJobPrerequisite,
  executeCommitmentJob,
  toCommitmentJob,
  type WorkLinkJobPayload,
} from "../commitment-pooling/jobs";
import {
  type DeferredWorkIdentityResolution,
  resolveDeferredWorkIdentity,
} from "../commitment-pooling/work-identity";
import { isCanonicalTransactionHash } from "../transactions/confirmation";
import type { TransactionSender } from "../transactions/types";
import type { StrandedCommitmentLookup } from "../work/stranded-intent";
import {
  AwaitingWorkConfirmation,
  reconcileWorkTransaction,
  retainedWorkBroadcastReference,
} from "../work/work-confirmation";
import { buildCommitmentContractCall } from "./commitment-call-builder";
import { type CommitmentChainReads, createCommitmentChainReads } from "./commitment-chain-reads";
import {
  clearActSendRecord,
  sendRecordedAct,
  settleActSend,
  waitingForRecordedSend,
} from "./commitment-send-record";
import { jobQueueDB } from "./db";
import { publishPendingEvidence } from "./evidence-publisher";
import { ActRefusedByChain, hasRecordedSend, isCreation, sendCheckpointOf } from "./queue-policy";
import { observeTransactionNonce } from "./send-guards";

// These refusals depend on the submitted identity, the promise's fixed settings,
// or the payload already recorded for an operation key.
const FIXED_COMMITMENT_REFUSALS = new Set([
  "ClaimModeMismatch",
  "ClaimTypeMismatch",
  "SelfCounterparty",
  "ServiceClaimPathRequired",
  "WorkLinkOperationConflict",
]);

function isFixedCommitmentRefusal(error: unknown): error is BaseError {
  if (!(error instanceof BaseError)) return false;
  const revert = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
  return (
    revert instanceof ContractFunctionRevertedError &&
    revert.data !== undefined &&
    FIXED_COMMITMENT_REFUSALS.has(revert.data.errorName)
  );
}

type UploadJson = typeof import("../data/ipfs/upload").uploadJSONToIPFS;
type BackUpMetadata = typeof import("../data/ipfs/pinata").verifyAndBackUpCommitmentMetadata;

export type CommitmentExecutorStore = Pick<
  typeof jobQueueDB,
  | "updateJob"
  | "getSeriesIdByClientId"
  | "storeClientSeriesIdMapping"
  | "storeClientCommitmentIdMapping"
  | "getJob"
>;

export interface CommitmentQueueExecutorDeps {
  reads?: CommitmentChainReads;
  store?: CommitmentExecutorStore;
  uploadJson?: UploadJson;
  backUpMetadata?: BackUpMetadata;
  publishEvidence?: typeof publishPendingEvidence;
  demoActive?: () => boolean;
  resolveWorkIdentity?: (input: {
    clientWorkId: string;
    chainId: number;
    garden: `0x${string}`;
    caller: `0x${string}`;
  }) => Promise<DeferredWorkIdentityResolution>;
  reconcile?: typeof reconcileWorkTransaction;
  /** Settles a lost send's intent from what the chain recorded; the default reads the pool's log. */
  settleStrandedIntent?: (job: Job, chainId: number, pendingHash: Hex) => Promise<Hex>;
  /** What the default settle asks of the chain; the default reads the pool's log. */
  lookUpLanded?: StrandedCommitmentLookup;
}

export type CommitmentQueueExecution =
  | { status: "complete"; txHash?: Hex; entityId?: bigint }
  | { status: "submitted"; txHash: Hex }
  | { status: "waiting"; reason: string }
  | { status: "identity-conflict"; reason: string }
  /** Gave up on something outside the queue. Terminal, but not a data conflict. */
  | { status: "unavailable"; reason: string };

/** As many tries as any other job gets, so a dead gateway cannot queue forever. */
const MAX_METADATA_ATTEMPTS = 5;
class CommitmentMetadataBackupError extends Error {}
class CommitmentMetadataBackupRouteUnavailable extends Error {}

async function recordMetadataFailure(
  job: Job,
  store: CommitmentExecutorStore,
  error: unknown
): Promise<Extract<CommitmentQueueExecution, { status: "waiting" | "unavailable" }>> {
  const attempts = Number(job.meta?.metadataAttempts ?? 0) + 1;
  // The caller also writes the in-memory job after a waiting return.
  job.meta = { ...(job.meta ?? {}), metadataAttempts: attempts };
  await store.updateJob({ ...job });
  logger.warn("[JobQueue] Commitment metadata publication failed", {
    jobId: job.id,
    attempts,
    error: error instanceof Error ? error.message : String(error),
  });
  return attempts >= MAX_METADATA_ATTEMPTS
    ? { status: "unavailable", reason: "metadata-unavailable" }
    : { status: "waiting", reason: "metadata-unpublished" };
}

/** Whether this job's call goes out in one atomic request with `earlier`'s, after it. */
function goesAfter(sender: TransactionSender, earlier: string, jobId: string): boolean {
  const order = sender.bundledWith ?? [];
  const at = order.indexOf(earlier);
  return at >= 0 && at < order.indexOf(jobId);
}

// ICommitmentPoolingModule.ClaimType.Individual; the payload carries the Solidity ordinal.
const CLAIM_TYPE_INDIVIDUAL = 1;

/** A creation whose words wait in the job, unpublished, with no send of it on record. */
function carriesUnpublishedWords(job: Job): boolean {
  const payload = job.payload as Partial<CommitmentCreationPayload>;
  return (
    Boolean(payload.metadata) &&
    !payload.metadataCID &&
    typeof job.meta?.submittedTxHash !== "string"
  );
}

/**
 * Publish a commitment's words, if it was composed before they could be.
 *
 * Composing works offline, so the member's title travels in the job rather than
 * as a CID. It has to become one before anything else touches this payload: the
 * creation hash covers the CID, and the recovery check compares that hash
 * against what the contract stored, so publishing later would make a successful
 * commitment look like a mismatch.
 *
 * The CID is written back to the stored job the moment it exists. Without that
 * the mutation lives only in memory, and `markJobFailed` re-reads the job from
 * storage — so a broadcast followed by any throw would lose the CID, the next
 * attempt would publish again, and the whole thing would rest on two uploads
 * returning byte-identical CIDs. They should, but a commitment that can never
 * be retried is too much to stake on "should".
 *
 * A failed upload is reported as waiting rather than thrown. Throwing here runs
 * `markJobFailed`, which spends one of five attempts on an outage that has
 * nothing to do with this commitment, and does it before the recovery read that
 * would have noticed the commitment already exists.
 *
 * Waiting forever is its own failure, though. The other waiting reasons resolve
 * inside the queue; this one depends on a service that may never come back, so
 * the attempts are counted separately and the job is allowed to fail once it
 * has tried as many times as any other. Silence in both directions was the
 * thing to avoid: dying invisibly after five attempts, and never dying at all.
 */
async function publishPendingCommitmentMetadata(
  job: Job,
  store: CommitmentExecutorStore,
  uploadJson?: UploadJson
): Promise<Extract<CommitmentQueueExecution, { status: "waiting" | "unavailable" }> | null> {
  if (job.kind !== "commitment") return null;
  const payload = job.payload as CommitmentCreationPayload;
  if (!payload.metadata || payload.metadataCID) return null;

  try {
    const upload = uploadJson ?? (await import("../data/ipfs/upload")).uploadJSONToIPFS;
    const { cid } = await upload(payload.metadata as unknown as Record<string, unknown>, {
      source: "commitment-creation",
      gardenAddress: payload.gardenAddress,
      metadataType: "commitment",
    });
    payload.metadataCID = cid;
    await store.updateJob({ ...job, payload });
    return null;
  } catch (error) {
    return recordMetadataFailure(job, store, error);
  }
}

/**
 * Whether what a creation sent ended without landing: its transaction reverted, or another took
 * the nonce it used, or the wallet gave up on the bundle it was in. A read that cannot say leaves
 * it waiting.
 */
async function sentCreationEnded(
  job: Job,
  reads: CommitmentChainReads,
  sender: TransactionSender
): Promise<boolean> {
  if (!isCreation(job.kind)) return false;
  const sent = sendCheckpointOf(job);
  const hash = job.meta?.submittedTxHash ?? sent?.transactionHash;
  if (typeof hash !== "string" || !isCanonicalTransactionHash(hash)) {
    const bundle = sent?.batchReference;
    if (bundle?.kind !== "wallet-calls" || !sender.reconcileBatch) return false;
    const outcome = await sender.reconcileBatch(bundle).catch(() => undefined);
    return outcome?.neverIncluded === true;
  }
  if (await reads.transactionReverted?.(hash)) return true;
  // A creation queued before its sends were recorded kept the nonce beside its hash.
  const used = sent?.transactionNonce;
  const nonce = used?.hash === hash ? used.nonce : job.meta?.submittedTxNonce;
  if (typeof nonce !== "number" || !reads.transactionSuperseded) return false;
  return reads.transactionSuperseded(hash, job.userAddress as Address, nonce).catch(() => false);
}

export async function executeCommitmentQueueJob(
  jobId: string,
  job: Job,
  chainId: number,
  sender: TransactionSender,
  deps: CommitmentQueueExecutorDeps = {}
): Promise<CommitmentQueueExecution> {
  // Demo mode answers reads from fixtures, but the sender is real: dev mock
  // auth reports `wallet`, so a connected wallet would sign a call built from
  // fixture ids against the deployed module. The act waits instead, which is
  // also the state the demo walk wants to show.
  if ((deps.demoActive ?? isDemoPoolingActive)()) {
    return { status: "waiting", reason: "demo-mode" };
  }
  const store = deps.store ?? jobQueueDB;
  const moduleAddress = getNetworkContracts(chainId).commitmentPoolingModule;
  const chainReads = deps.reads ?? createCommitmentChainReads({ chainId, moduleAddress });
  // A creation kept as submitted when its receipt outlasted the queue's limit (PRD-1551) made
  // nothing if that transaction then reverted, or can never land once another took its nonce
  // (a cancel or a replacement). Its hash and its send record are cleared so the creation can go
  // again, as one that ended so inside the wait always could; the chain is still asked for it
  // first, so a replacement that landed is recovered, not sent twice. One pending or unknown keeps
  // waiting.
  if (await sentCreationEnded(job, chainReads, sender)) await clearActSendRecord(job, store);
  const sendOnRecord = hasRecordedSend(job) || Boolean(retainedWorkBroadcastReference(jobId));
  if (sendOnRecord && !isCreation(job.kind)) {
    return settleActSend(jobId, job, chainId, sender, store, chainReads, deps);
  }
  // Add and Send's second act goes after its proof: sent first, it would settle
  // the team before the proof and its credit were on the record. A proof that
  // landed has left the queue; one that was discarded took this send with it.
  // In one request with its proof, after it, the send lands with it or not at all.
  const proofJobId = commitmentJobPrerequisite(job.kind, job.payload);
  const ridesWithProof = proofJobId !== null && goesAfter(sender, proofJobId, jobId);
  if (proofJobId && job.kind !== "workLink" && !ridesWithProof) {
    const proof = await store.getJob(proofJobId);
    if (proof && !proof.synced) return { status: "waiting", reason: "proof-not-landed" };
  }
  // Words composed offline ride the job and are published only when the promise sends, and no send
  // can go before they are, so nothing of such a promise is on the chain yet. One the chain can no
  // longer keep is refused before its words are published; one whose standing can't be read waits
  // with them unpublished.
  if (job.kind === "commitment" && carriesUnpublishedWords(job)) {
    const standing = await readCreationStanding(
      job.payload as CommitmentCreationPayload,
      chainReads
    );
    if (standing === "unreadable") return { status: "waiting", reason: "windows-unavailable" };
    if (standing !== "open") return { status: "unavailable", reason: standing };
  }
  if (job.kind === "evidence") {
    const published = await (deps.publishEvidence ?? publishPendingEvidence)(jobId, job);
    if (!published.published) {
      return published.terminal
        ? { status: "unavailable", reason: published.reason }
        : { status: "waiting", reason: published.reason };
    }
  }
  const uploadFailure = await publishPendingCommitmentMetadata(job, store, deps.uploadJson);
  if (uploadFailure) return uploadFailure;
  let executionJob = job;
  if (job.kind === "workLink") {
    const payload = job.payload as WorkLinkJobPayload;
    if (typeof payload.clientWorkId === "string" && !payload.resolvedWorkUID) {
      if (payload.sourceWorkJobId) {
        const source = await store.getJob(payload.sourceWorkJobId);
        if (source && !source.synced && source.attempts >= 5) {
          return { status: "identity-conflict", reason: "source-work-terminal" };
        }
        if (source && !source.synced) return { status: "waiting", reason: "work-not-indexed" };
      }
      const resolution = await (deps.resolveWorkIdentity ?? resolveDeferredWorkIdentity)({
        clientWorkId: payload.clientWorkId,
        chainId,
        garden: payload.gardenAddress as `0x${string}`,
        caller: job.userAddress as `0x${string}`,
      });
      if (resolution.status === "waiting") {
        return { status: "waiting", reason: "work-not-indexed" };
      }
      if (resolution.status === "retryable") {
        throw new Error(resolution.reason);
      }
      if (resolution.status === "conflict") {
        return { status: "identity-conflict", reason: resolution.reason };
      }
      // Keep the persisted payload canonical. Resolution is deterministic from
      // clientWorkId and is repeated on retry instead of adding a mutable cache
      // field that would make a legitimate re-enqueue look like a conflict.
      executionJob = {
        ...job,
        payload: { ...payload, resolvedWorkUID: resolution.workUID },
      };
    }
  }
  const commitmentJob = {
    ...toCommitmentJob({ ...executionJob, id: jobId }, chainId, moduleAddress),
    sendOnRecord,
  };

  let result: Awaited<ReturnType<typeof executeCommitmentJob>>;
  try {
    result = await executeCommitmentJob(commitmentJob, {
      ...chainReads,
      resolveSeriesId: (clientSeriesId) => store.getSeriesIdByClientId(clientSeriesId),
      send: async ({ kind, payload, moduleAddress: target, chainId: targetChain }) => {
        // Recovery or a pending receipt can complete without reading IPFS.
        // The Agent backs up the bytes behind the CID, including reused group metadata
        // whose parsed display fields may differ from the original JSON.
        if (kind === "commitment") {
          const { metadata, metadataCID } = payload as CommitmentCreationPayload;
          if (metadata) {
            let backup: Awaited<ReturnType<BackUpMetadata>>;
            try {
              const backUp =
                deps.backUpMetadata ??
                (await import("../data/ipfs/pinata")).verifyAndBackUpCommitmentMetadata;
              backup = await backUp(metadataCID);
            } catch (error) {
              throw new CommitmentMetadataBackupError("Could not verify and back up the metadata", {
                cause: error,
              });
            }
            if (backup === "route-unavailable")
              throw new CommitmentMetadataBackupRouteUnavailable();
          }
        }
        const claim = kind === "claim" ? (payload as ClaimJobPayload) : null;
        const beforeBroadcast = claim
          ? () =>
              chainReads.assertClaimRewardAgreed(
                claim.commitmentId,
                claim.kind === CLAIM_TYPE_INDIVIDUAL
                  ? (job.userAddress as Address)
                  : claim.gardenContext
              )
          : undefined;
        await beforeBroadcast?.();
        const built = buildCommitmentContractCall(kind, payload);
        const call = {
          address: target,
          // The job's owner signs it. Named here, a single send and a bundle of
          // these are both held to that address, whoever is connected by then.
          account: job.userAddress as Address,
          abi: CommitmentPoolingModuleABI,
          functionName: built.functionName,
          args: built.args,
          chainId: targetChain,
        };
        // A creation is recorded as the other acts are, so one whose answer is lost is neither
        // dropped nor sent twice. One whose transaction is known went out all the same: kept as
        // submitted, the next pass waits for the chain to show it.
        if (isCreation(job.kind)) {
          try {
            return await sendRecordedAct(jobId, job, call, sender, store, {
              readChainHead: chainReads.readChainHead,
            });
          } catch (error) {
            if (!(error instanceof AwaitingWorkConfirmation)) throw error;
            // Keep the nonce it used while the network holds it: only that can later show
            // another transaction took its place.
            await observeTransactionNonce(job, chainReads, store);
            const sent = sendCheckpointOf(job)?.transactionHash;
            if (!sent) throw error;
            return sent;
          }
        }
        // A wallet estimates inside its own send, after the intent is recorded;
        // asking the chain first keeps a refusal a refusal. A send riding with its
        // proof could only revert alone (`EvidenceRequired`); its request is
        // simulated whole before anything is signed.
        try {
          if (!ridesWithProof)
            await chainReads.simulateSend?.({
              address: target,
              functionName: built.functionName,
              args: built.args,
              account: job.userAddress as Address,
              chainId: targetChain,
            });
        } catch (simulationError) {
          // Reward state may have changed since preflight. Only that dependency waits.
          await beforeBroadcast?.();
          throw isFixedCommitmentRefusal(simulationError)
            ? new ActRefusedByChain(simulationError)
            : simulationError;
        }
        // Read after the simulation, and again just before the intent, after any
        // prompt: nothing this send does can land in that block or before, so an
        // earlier ask never passes for this one. The first read must succeed; a
        // second that cannot keeps the first.
        const head = await chainReads.readChainHead?.();
        const firstHead = head && { intentBlock: head.number, intentChainTime: head.timestamp };
        try {
          return await sendRecordedAct(jobId, job, call, sender, store, {
            readChainHead: chainReads.readChainHead,
            headBeforeSend: firstHead,
            beforeBroadcast,
          });
        } catch (error) {
          // Its receipt did not come in time: keep the nonce the transaction
          // used while the network still holds it.
          if (error instanceof AwaitingWorkConfirmation)
            await observeTransactionNonce(job, chainReads, store);
          throw error;
        }
      },
    });
  } catch (error) {
    if (error instanceof CommitmentMetadataBackupRouteUnavailable) {
      return { status: "waiting", reason: "metadata-backup-route-unavailable" };
    }
    if (error instanceof CommitmentMetadataBackupError) {
      return recordMetadataFailure(job, store, error.cause);
    }
    const waiting = waitingForRecordedSend(error);
    if (waiting) return waiting;
    if (error instanceof EarnedRewardWaiting && !hasRecordedSend(job))
      return { status: "waiting", reason: error.reason };
    throw error;
  }

  if (sendOnRecord && isCreation(job.kind)) {
    // The chain answered for its request key with a different promise, so nothing this job sends
    // can land: its record would only have it checked again for good.
    if (result.status === "identity-conflict") await clearActSendRecord(job, store);
    // The chain was just asked for it by its request key and holds none, which is what a lost
    // send needs to know; it is offered again only as any other act is.
    if (result.status === "waiting" && result.reason === "pending-first-send") {
      const settled = await settleActSend(jobId, job, chainId, sender, store, chainReads, {
        ...deps,
        lookUpLanded: deps.lookUpLanded ?? (async () => ({ status: "absent" })),
      });
      // It landed; the next pass reads its id back.
      return settled.status === "complete" && settled.txHash
        ? { status: "submitted", txHash: settled.txHash }
        : settled;
    }
  }

  // A promise the chain can no longer keep is given up on, as on anything outside the queue:
  // nothing about it conflicts with the chain, and sending it again cannot help.
  if (result.status === "refused") return { status: "unavailable", reason: result.reason };
  if (result.status === "recovered") {
    if (result.entityId !== undefined && job.kind === "commitmentSeries") {
      await store.storeClientSeriesIdMapping(
        (job.payload as CommitmentSeriesJobPayload).clientSeriesId,
        result.entityId,
        jobId,
        chainId
      );
    }
    if (result.entityId !== undefined && job.kind === "commitment") {
      await store.storeClientCommitmentIdMapping(
        (job.payload as CommitmentCreationPayload).clientCommitmentId,
        result.entityId,
        jobId,
        chainId
      );
    }
    return { status: "complete", entityId: result.entityId };
  }
  return result.status === "sent"
    ? isCreation(job.kind)
      ? { status: "submitted", txHash: result.txHash }
      : { status: "complete", txHash: result.txHash }
    : result;
}
