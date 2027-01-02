import type { Job, WorkJobPayload } from "../../types/job-queue";
import { retryOnceAfterQuotaCleanup } from "../../utils/storage/quota";
import {
  createJobMediaRows,
  describeAttachments,
  findExistingWorkJob,
  serializeJobPayload,
} from "./db-media";
import type { JobQueueDatabase } from "./db-schema";
import { trackPrivateQueueEvent } from "./job-analytics";
import { workCompletionScope } from "./work-completions";
import { dependentWorkLinkPayload } from "../commitment-pooling/work-link-intent";
import { canonicalJobPayload, commitmentJobIdentity } from "../commitment-pooling/job-identity";
import type { ProofAndSendAdmission } from "./ports";
import {
  hasRecordedSend,
  isTerminallyFailedJob,
  matchingCommitmentJob,
  payloadWithoutSendRecord,
} from "./queue-policy";
import { compareAddresses } from "../../utils/blockchain/address";

function linkedPayloadFor(
  dependent: NonNullable<WorkJobPayload["dependentWorkLink"]>,
  sourceWorkJobId: string
) {
  return {
    ...dependentWorkLinkPayload(
      dependent.clientWorkId,
      {
        commitmentId: dependent.commitmentId,
        requirementIndex: dependent.requirementIndex,
        garden: dependent.gardenAddress,
      },
      sourceWorkJobId
    ),
    operationKey: dependent.operationKey,
  };
}

/** Work, its files and its dependent link are admitted as one durable write. */
export async function admitStoredJob<T = unknown>(
  db: JobQueueDatabase,
  job: Omit<Job<T>, "id" | "createdAt" | "attempts" | "synced">
): Promise<string> {
  // Validate userAddress is provided (required for user-scoped queries)
  if (!job.userAddress) {
    throw new Error("userAddress is required when adding a job");
  }

  if (job.kind === "work") {
    const clientId = (job.payload as WorkJobPayload).clientWorkId;
    if (clientId && job.chainId) {
      const completed = await db.work_completions.get(
        workCompletionScope(job.userAddress, job.chainId, clientId)
      );
      if (completed) return completed.jobId;
    }
  }
  const id = crypto.randomUUID();
  const timestamp = Date.now();

  const jobData: Job<T> = {
    ...job,
    userAddress: job.userAddress.toLowerCase() as Job["userAddress"],
    id,
    createdAt: timestamp,
    attempts: 0,
    synced: false,
  } as Job<T>;

  if (jobData.kind === "work") {
    const checkpoint = (jobData.payload as WorkJobPayload).uploadCheckpoint;
    if (checkpoint?.transactionHash)
      jobData.meta = {
        ...jobData.meta,
        submittedTxHash: checkpoint.transactionHash,
        waitingForDependency: true,
        waitingReason: "awaiting-confirmation",
      };
  }
  const imageRows = await createJobMediaRows(id, job as Pick<Job, "kind" | "payload">, timestamp);
  jobData.payload = serializeJobPayload(jobData) as T;
  if (jobData.kind === "work") {
    jobData.attachments = describeAttachments(imageRows);
    const payload = jobData.payload as WorkJobPayload;
    const checkpoint = payload.uploadCheckpoint;
    const queuedHashes = imageRows.map((row) => row.contentHash).join();
    if (checkpoint?.expectedHashes && checkpoint.expectedHashes.join() !== queuedHashes) {
      // Edits can add, remove or replace attachments. Reuse cached files, but wait for the
      // next encoding pass to report progress for this submission.
      const { expectedHashes: _previous, ...retained } = checkpoint;
      payload.uploadCheckpoint = retained;
    }
  }

  try {
    return await retryOnceAfterQuotaCleanup(() =>
      db.transaction(
        "rw",
        db.jobs,
        db.job_images,
        db.work_completions,
        db.client_work_id_mappings,
        async () => {
          if (jobData.kind === "work") {
            const clientId = (jobData.payload as WorkJobPayload).clientWorkId;
            if (clientId) {
              const completed = await db.work_completions.get(
                workCompletionScope(jobData.userAddress, jobData.chainId!, clientId)
              );
              if (completed) return completed.jobId;
              const legacy = await db.client_work_id_mappings.get(clientId);
              const legacyIsUnscoped =
                legacy &&
                (await db.work_completions
                  .filter((row) => row.clientWorkId === clientId)
                  .count()) === 0;
              if (legacyIsUnscoped) {
                const payload = jobData.payload as WorkJobPayload;
                payload.uploadCheckpoint = {
                  submittedAt: new Date(legacy.createdAt).toISOString(),
                  files: {},
                  ...payload.uploadCheckpoint,
                  transactionHash: legacy.attestationId as `0x${string}`,
                };
                jobData.meta = {
                  ...jobData.meta,
                  legacyConfirmation: true,
                  waitingForDependency: true,
                  waitingReason: "awaiting-confirmation",
                };
              }
            }
          }
          const scopedJobs = await db.jobs
            .where("userAddress")
            .equals(jobData.userAddress)
            .toArray();
          if (["claim", "evidence", "confirmation"].includes(jobData.kind)) {
            const matching = matchingCommitmentJob(
              scopedJobs,
              jobData.kind,
              jobData.payload,
              jobData.chainId
            );
            if (matching) {
              if (!matching.same)
                throw new Error(`offline_job_identity_conflict:${matching.identity}`);
              return matching.job.id;
            }
          }
          const existing = findExistingWorkJob(scopedJobs, jobData as Job);
          const incomingDependent =
            jobData.kind === "work"
              ? (jobData.payload as WorkJobPayload).dependentWorkLink
              : undefined;
          const storedPayload = existing?.payload as WorkJobPayload | undefined;
          const storedDependent = storedPayload?.dependentWorkLink;
          const sourceId = existing?.id ?? id;
          if (
            incomingDependent &&
            storedPayload &&
            ((jobData.payload as WorkJobPayload).actionUID !== storedPayload.actionUID ||
              !compareAddresses(
                (jobData.payload as WorkJobPayload).gardenAddress,
                storedPayload.gardenAddress
              ) ||
              (storedDependent &&
                canonicalJobPayload(linkedPayloadFor(storedDependent, sourceId)) !==
                  canonicalJobPayload(linkedPayloadFor(incomingDependent, sourceId))))
          )
            throw new Error("work-link-intent-mismatch");
          const dependent = storedDependent ?? incomingDependent;
          if (dependent) {
            const linkedPayload = linkedPayloadFor(dependent, sourceId);
            const identity = commitmentJobIdentity("workLink", linkedPayload);
            const activeLinks = scopedJobs.filter(
              (row) =>
                row.kind === "workLink" &&
                row.chainId === jobData.chainId &&
                !isTerminallyFailedJob(row)
            );
            // Older Work may already have a child without the sealed target on its payload.
            if (
              activeLinks.some(
                (row) =>
                  (row.payload as { sourceWorkJobId?: string }).sourceWorkJobId === sourceId &&
                  canonicalJobPayload(payloadWithoutSendRecord(row)) !==
                    canonicalJobPayload(linkedPayload)
              )
            )
              throw new Error("work-link-intent-mismatch");
            const existingLink = activeLinks.find(
              (row) => commitmentJobIdentity(row.kind, row.payload) === identity
            );
            if (existingLink) {
              if (
                canonicalJobPayload(payloadWithoutSendRecord(existingLink)) !==
                canonicalJobPayload(linkedPayload)
              )
                throw new Error(`offline_job_identity_conflict:${identity}`);
            } else {
              await db.jobs.add({
                id: crypto.randomUUID(),
                kind: "workLink",
                payload: linkedPayload,
                userAddress: jobData.userAddress,
                chainId: jobData.chainId,
                meta: { chainId: jobData.chainId },
                createdAt: timestamp,
                attempts: 0,
                synced: false,
              });
            }
            if (existing && !storedDependent) {
              await db.jobs.update(existing.id, {
                payload: { ...storedPayload, dependentWorkLink: dependent },
              });
            }
          }
          if (existing) return existing.id;
          await db.jobs.add(jobData as Job);
          if (imageRows.length > 0) await db.job_images.bulkAdd(imageRows);
          return id;
        }
      )
    );
  } catch (error) {
    trackPrivateQueueEvent("job_queue_storage_failed", {
      job_kind: job.kind,
      file_count: imageRows.length,
      total_size: imageRows.reduce((sum, image) => sum + image.fileData.data.byteLength, 0),
    });
    throw error;
  }
}

/** Publish both rows in one transaction, or only the proof when another send stands. */
export async function admitStoredProofAndSend(
  db: JobQueueDatabase,
  { proof, send, owner, chainId }: ProofAndSendAdmission
) {
  const userAddress = owner.toLowerCase() as Job["userAddress"];
  const addedJob = (kind: string, payload: unknown): Job => ({
    id: crypto.randomUUID(),
    kind,
    payload,
    userAddress,
    chainId,
    createdAt: Date.now(),
    attempts: 0,
    synced: false,
    meta: { chainId },
  });
  const newProof = addedJob("evidence", proof);
  const imageRows = await createJobMediaRows(newProof.id, newProof, newProof.createdAt);
  return retryOnceAfterQuotaCleanup(() =>
    db.transaction("rw", [db.jobs, db.job_images, db.execution_claims], async () => {
      const jobs = await db.jobs.where("userAddress").equals(userAddress).toArray();
      const existingProof = matchingCommitmentJob(jobs, "evidence", proof, chainId);
      if (existingProof && !existingProof.same)
        throw new Error(`offline_job_identity_conflict:${existingProof.identity}`);

      const lead = existingProof?.job ?? newProof;
      const proofJobId = lead.id;
      const followerPayload = { ...send, afterEvidenceJobId: proofJobId };
      const existingSend = matchingCommitmentJob(jobs, "confirmation", followerPayload, chainId);
      const added = existingProof ? [] : [lead];
      if (existingSend?.same) return { proofJobId, followUpJobId: existingSend.job.id, added };

      // A standalone send or a discard may already be using the existing proof. Coordinate
      // with its lease in the same write that would make the follower visible.
      const lease = existingProof ? await db.execution_claims.get(proofJobId) : undefined;
      if (lease && lease.expiresAt > Date.now()) throw new Error("already-processing");
      const addProof = async () => {
        await db.jobs.add(lead);
        if (imageRows.length > 0) await db.job_images.bulkAdd(imageRows);
      };
      if (existingSend || lead.synced || hasRecordedSend(lead)) {
        // An earlier submission stands. The promise can offer its standalone send.
        if (!existingProof) await addProof();
        return { proofJobId, added };
      }

      // A suspended holder must not resume its standalone send or discard after the upgrade.
      if (lease) await db.execution_claims.delete(proofJobId);
      const follower = addedJob("confirmation", followerPayload);
      const followUpJobId = follower.id;
      if (!existingProof) await addProof();
      await db.jobs.add(follower);
      added.push(follower);
      return { proofJobId, followUpJobId, added };
    })
  );
}
