import type { Address } from "../../types/domain";
import type { Job, JobKindMap } from "../../types/job-queue";
import {
  commitmentJobIdentity,
  commitmentJobPrerequisite,
} from "../commitment-pooling/job-identity";
import {
  PROOF_FOLLOWER_CHANGED,
  proofAndSendBudget,
  proofAndSendPair,
  proofFollowerOf,
} from "../commitment-pooling/proof-and-send";
import { retainedWorkBroadcast } from "../work/work-confirmation";
import { CLAIM_TTL_MS } from "./db";
import { JobMaintenance } from "./job-maintenance";
import { createJobProcessor } from "./process-job";
import { processTogether } from "./process-together";
import type {
  AddJobOptions,
  FlushContext,
  FlushResult,
  JobQueueDependencies,
  JobQueueHandle,
  ProcessJobResult,
} from "./ports";
import { admissionMeta, hasRecordedSend, matchingCommitmentJob } from "./queue-policy";
import { createQueueReaders } from "./queue-readers";
import { createJobRecovery } from "./job-recovery";
import { claimScope } from "./take-up-hold";

export function createJobQueue(deps: JobQueueDependencies): JobQueueHandle {
  const readers = createQueueReaders(deps.store, deps.events);
  const recovery = createJobRecovery(deps.store, deps.events, deps.executionClaims, deps.analytics);
  const maintenance = new JobMaintenance(deps.store, deps.analytics, deps.logger);
  const processJob = createJobProcessor({ ...deps, maintenance });
  let flushPromise: Promise<FlushResult> | null = null;
  let flushScope: string | null = null;
  let claimWake: ReturnType<typeof setTimeout> | undefined;
  let cachedStorageQuota: Awaited<ReturnType<typeof deps.quota.get>> | null = null;
  let cachedStorageQuotaFetchedAt = 0;
  const detachLifecycle = deps.lifecycle.attach(() => undefined);

  const getCachedStorageQuota = async () => {
    const now = deps.clock.now();
    if (
      cachedStorageQuota &&
      now - cachedStorageQuotaFetchedAt < deps.config.storageQuotaCacheTTL
    ) {
      return cachedStorageQuota;
    }
    cachedStorageQuota = await deps.quota.get();
    cachedStorageQuotaFetchedAt = now;
    return cachedStorageQuota;
  };

  const requestSync = () => {
    deps.events.emit("queue:sync-requested", undefined);
    try {
      deps.backgroundSync.request();
    } catch (error) {
      deps.logger.debug("[JobQueue] Failed to register background sync", { error });
    }
  };

  const retryHeldClaim = () => {
    if (claimWake !== undefined) return;
    // A reload can see the claim's lease before it expires. Request a fresh
    // pass even if connectivity stays confirmed and no other wake comes in.
    claimWake = setTimeout(() => {
      claimWake = undefined;
      requestSync();
    }, CLAIM_TTL_MS);
  };

  const flushInternal = async (context: FlushContext): Promise<FlushResult> => {
    if (!context.userAddress) throw new Error("userAddress is required for flush operation");
    const jobs = (
      await deps.store.getJobs({ userAddress: context.userAddress, synced: false })
    ).filter((job) => !context.kinds || context.kinds.includes(job.kind));
    if (jobs.length === 0) {
      const result = { processed: 0, failed: 0, skipped: 0 };
      deps.events.emit("queue:sync-completed", { result });
      return result;
    }

    // A job that goes after another in this pass (Add and Send's send after its
    // proof) is taken once that one has landed, and left untried when it has not.
    // Tried first, it would be held back as waiting well after its proof landed.
    // Where the sender takes the two as one request, they go together instead.
    const unsent = new Set(jobs.map((job) => job.id));
    const waitsInPass = (job: Job) =>
      unsent.has(commitmentJobPrerequisite(job.kind, job.payload) ?? "");
    const ordered = [...jobs.filter((job) => !waitsInPass(job)), ...jobs.filter(waitsInPass)];
    const followerOf = new Map<string, Job>();
    for (const job of jobs) {
      const lead = commitmentJobPrerequisite(job.kind, job.payload);
      if (lead && unsent.has(lead)) followerOf.set(lead, job);
    }
    const sentWithLead = new Set<string>();

    let processed = 0;
    let failed = 0;
    let skipped = 0;
    const count = (job: Job, result: ProcessJobResult) => {
      if (result.success) {
        processed += 1;
        unsent.delete(job.id);
      } else if (result.skipped) {
        skipped += 1;
        if (job.kind === "claim" && result.error === "already-processing") retryHeldClaim();
      } else failed += 1;
    };
    for (let index = 0; index < ordered.length; index += 1) {
      const job = ordered[index];
      if (sentWithLead.has(job.id)) continue;
      if (waitsInPass(job)) skipped += 1;
      else {
        try {
          const follower =
            job.kind === "evidence" ? proofFollowerOf(job, jobs) : followerOf.get(job.id);
          // A check that fails pairs nothing: the two go the plain way, one signature each.
          const budget =
            follower && context.sendsWith
              ? await context.sendsWith(job, follower).catch((error: unknown) => {
                  deps.logger.warn("[JobQueue] Pairing check failed; sending the pair one by one", {
                    jobId: job.id,
                    followerJobId: follower.id,
                    error,
                  });
                  return null;
                })
              : null;
          if (follower && budget) {
            sentWithLead.add(follower.id);
            const pair = await deps.scheduler.schedule(() =>
              processTogether(processJob, {
                leadJobId: job.id,
                followerJobId: follower.id,
                context,
                batchBudget: budget,
              })
            );
            count(job, pair.lead);
            count(follower, pair.follower);
          } else {
            const scope =
              job.kind === "claim" ? claimScope(job.userAddress, job.payload) : undefined;
            count(
              job,
              await deps.scheduler.schedule(() =>
                processJob(job.id, context, {
                  claimScope: scope,
                  ...(job.kind === "evidence" ? { observedFollower: follower?.id ?? null } : {}),
                })
              )
            );
          }
        } catch (error) {
          failed += 1;
          const errorMessage = error instanceof Error ? error.message : "Unknown error";
          deps.events.emit("job:failed", { jobId: job.id, job, error: errorMessage });
        }
      }
      if ((index + 1) % 3 === 0 && index + 1 < ordered.length) await deps.scheduler.yield();
    }
    const result = { processed, failed, skipped };
    deps.events.emit("queue:sync-completed", { result });
    return result;
  };

  const processProofAct = async (job: Job, context: Parameters<typeof processJob>[1]) => {
    const planAndSend = async () => {
      const jobs = await deps.store.getJobs({ userAddress: job.userAddress, synced: false });
      const pair = proofAndSendPair(jobs, job.id);
      const canStartPair =
        context.explicit &&
        pair &&
        !hasRecordedSend(pair.proof) &&
        !hasRecordedSend(pair.send) &&
        !retainedWorkBroadcast(pair.proof.id) &&
        !retainedWorkBroadcast(pair.send.id);
      const budget = canStartPair
        ? await proofAndSendBudget(
            context.transactionSender,
            pair.proof.chainId || deps.config.defaultChainId
          )
        : null;
      if (!pair || !budget) {
        const result = await processJob(job.id, context, {
          observedFollower: job.kind === "evidence" ? (pair?.send.id ?? null) : undefined,
        });
        return { result, changed: result.error === PROOF_FOLLOWER_CHANGED };
      }
      await recovery.retryJob(job.id === pair.proof.id ? pair.send.id : pair.proof.id);
      const { lead, follower } = await processTogether(processJob, {
        leadJobId: pair.proof.id,
        followerJobId: pair.send.id,
        context,
        batchBudget: budget,
      });
      return {
        result: job.id === pair.proof.id ? lead : follower,
        changed: lead.error === PROOF_FOLLOWER_CHANGED,
      };
    };
    const first = await planAndSend();
    return first.changed ? (await planAndSend()).result : first.result;
  };

  return {
    async addJob<K extends keyof JobKindMap>(
      kind: K,
      payload: JobKindMap[K],
      userAddress: Address,
      meta?: Record<string, unknown>,
      options?: AddJobOptions
    ): Promise<string> {
      if (!userAddress) throw new Error("userAddress is required when adding a job");
      const chainId = (meta as { chainId?: number })?.chainId || deps.config.defaultChainId;
      const isOnline = deps.connectivity.isOnline();
      const persistedPayload = deps.admission.prepare({ kind, payload, chainId, userAddress });
      const identity = commitmentJobIdentity(kind, persistedPayload);
      if (identity) {
        const existingJobs = await deps.store.getJobs({ userAddress, kind: String(kind) });
        const existing = matchingCommitmentJob(existingJobs, kind, persistedPayload, chainId);
        if (existing) {
          if (!existing.same) throw new Error(`offline_job_identity_conflict:${existing.identity}`);
          return existing.job.id;
        }
      }

      deps.analytics.storageWarning(kind, await getCachedStorageQuota(), isOnline);
      const storedMeta = { chainId, ...meta, ...admissionMeta(kind) };
      const jobId = await deps.store.addJob({
        kind,
        payload: persistedPayload,
        meta: storedMeta,
        chainId,
        userAddress,
      });
      const pendingJob: Job = {
        id: jobId,
        kind,
        payload: persistedPayload,
        meta: storedMeta,
        chainId,
        userAddress,
        createdAt: deps.clock.now(),
        attempts: 0,
        synced: false,
      };
      // A repeated admission must project the stored job, not a newer editable draft.
      const job = kind === "work" ? await deps.store.getJob(jobId) : pendingJob;
      if (!job) return jobId;
      deps.analytics.jobCreated(kind, isOnline, chainId);
      if (import.meta.env?.VITE_QUEUE_DEBUG === "true") {
        const value = persistedPayload as unknown as Record<string, unknown>;
        const mediaCount = Array.isArray(value?.media) ? value.media.length : 0;
        deps.logger.debug("[JobQueue] addJob", {
          jobId,
          kind,
          chainId,
          userAddress,
          isOnline,
          mediaCount,
        });
      }
      deps.events.emit("job:added", { jobId, job });
      if (options?.wake !== false) requestSync();
      return jobId;
    },

    async addProofAndSend(proof, owner, chainId) {
      if (!owner) throw new Error("userAddress is required when adding a job");
      const prepared = deps.admission.prepare({
        kind: "evidence",
        payload: proof,
        chainId,
        userAddress: owner,
      });
      const send = deps.admission.prepare({
        kind: "confirmation",
        payload: {
          action: "submit",
          commitmentId: proof.commitmentId,
          gardenAddress: proof.gardenAddress,
        },
        chainId,
        userAddress: owner,
      });
      const isOnline = deps.connectivity.isOnline();
      deps.analytics.storageWarning("evidence", await getCachedStorageQuota(), isOnline);
      const { added, ...admitted } = await deps.store.addProofAndSend({
        proof: prepared,
        send,
        owner,
        chainId,
      });
      for (const job of added) {
        deps.analytics.jobCreated(job.kind, isOnline, chainId);
        deps.events.emit("job:added", { jobId: job.id, job });
      }
      requestSync();
      return admitted;
    },

    async processJob(jobId, context) {
      let job: Job | undefined;
      try {
        job = await deps.store.getJob(jobId);
      } catch (error) {
        // The processor can report a held lease without claiming it or sending this job.
        return processJob(jobId, context, { lookupFailure: { error } });
      }
      if (job && (job.kind === "evidence" || job.kind === "confirmation"))
        return processProofAct(job, context);
      const scope = job?.kind === "claim" ? claimScope(job.userAddress, job.payload) : undefined;
      return processJob(jobId, context, {
        claimScope: scope === context.takeUpScope ? undefined : scope,
      });
    },

    processTogether: (leadJobId, followerJobId, context, batchBudget) =>
      processTogether(processJob, { leadJobId, followerJobId, context, batchBudget }),

    requestSync,

    flush(context) {
      // Only a flush of the same scope can stand in for this one. A passkey's
      // commitment-only flush answering a caller that asked for everything would
      // report its work and decisions as processed without ever looking at them.
      const scope = `${context.userAddress}|${context.kinds ? [...context.kinds].sort().join(",") : "*"}`;
      if (flushPromise && flushScope === scope) return flushPromise;
      const earlier = flushPromise;
      const run: Promise<FlushResult> = (async () => {
        // A different scope waits its turn instead of running beside it, so the
        // kinds the two share are never processed twice.
        if (earlier) await earlier.catch(() => undefined);
        return flushInternal(context);
      })().finally(() => {
        if (flushPromise !== run) return;
        flushPromise = null;
        flushScope = null;
      });
      flushPromise = run;
      flushScope = scope;
      return run;
    },

    retryJob: recovery.retryJob,
    discardJob: recovery.discardJob,
    getStats: readers.getStats,
    getJobs: readers.getJobs,
    getJobsWithImages: readers.getJobsWithImages,
    hasPendingJobs: readers.hasPendingJobs,
    getPendingCount: readers.getPendingCount,
    subscribe: readers.subscribe,
    onSyncCompleted(listener) {
      return deps.events.on("queue:sync-completed", ({ result }) => listener(result));
    },
    onSyncRequested(listener) {
      return deps.events.on("queue:sync-requested", listener);
    },
    onBackgroundSyncRequested(listener) {
      return deps.events.on("background:sync-requested", listener);
    },
    async cleanup() {
      clearTimeout(claimWake);
      claimWake = undefined;
      detachLifecycle();
      await deps.store.cleanup();
    },
  };
}
