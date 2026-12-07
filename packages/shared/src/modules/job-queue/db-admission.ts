import type { Job, WorkJobPayload } from "../../types/job-queue";
import { retryOnceAfterQuotaCleanup } from "../../utils/storage/quota";
import { createJobMediaRows, findExistingWorkJob, serializeJobPayload } from "./db-media";
import type { JobQueueDatabase } from "./db-schema";
import { trackPrivateQueueEvent } from "./job-analytics";
import { workCompletionScope } from "./work-completions";
import { dependentWorkLinkPayload } from "../commitment-pooling/work-link-intent";
import { canonicalJobPayload, commitmentJobIdentity } from "../commitment-pooling/job-identity";
import type { ProofAndSendAdmission } from "./ports";
import {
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
            const matching = matchingCommitmentJob(scopedJobs, jobData.kind, jobData.payload);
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
  return retryOnceAfterQuotaCleanup(() =>
    db.transaction("rw", db.jobs, async () => {
      const jobs = await db.jobs.where("userAddress").equals(userAddress).toArray();
      const existingProof = matchingCommitmentJob(jobs, "evidence", proof);
      if (existingProof && !existingProof.same)
        throw new Error(`offline_job_identity_conflict:${existingProof.identity}`);

      const lead = existingProof?.job ?? addedJob("evidence", proof);
      const proofJobId = lead.id;
      const followerPayload = { ...send, afterEvidenceJobId: proofJobId };
      const existingSend = matchingCommitmentJob(jobs, "confirmation", followerPayload);
      const added = existingProof ? [] : [lead];
      if (existingSend && !existingSend.same) {
        if (!existingProof) await db.jobs.add(lead);
        return { proofJobId, added };
      }

      const follower = existingSend?.job ?? addedJob("confirmation", followerPayload);
      const followUpJobId = follower.id;
      // Even an older standalone proof can be attached. A flush that saw it before this
      // transaction must come back with the same follower before it starts a standalone send.
      lead.meta = { ...lead.meta, followUpJobId };
      if (existingProof) await db.jobs.update(lead.id, { meta: lead.meta });
      else await db.jobs.add(lead);
      if (!existingSend) {
        await db.jobs.add(follower);
        added.push(follower);
      }
      return { proofJobId, followUpJobId, added };
    })
  );
}
