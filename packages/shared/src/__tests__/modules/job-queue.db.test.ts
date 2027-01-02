import { describe, expect, it, onTestFinished, vi } from "vitest";

// Ensure fake-indexeddb is loaded before job-queue module
import "fake-indexeddb/auto";

import { createJobQueue } from "../../modules/job-queue/queue";
import { claimScope } from "../../modules/job-queue/take-up-hold";
import { proofAndSendPair } from "../../modules/commitment-pooling/proof-and-send";
import type { ContractCall, TransactionSender } from "../../modules/transactions/types";
import { acquireWorkJobs, claimWorkJobs } from "../../modules/work/work-confirmation";
import { createJobQueueDependencies } from "../test-utils/job-queue-fakes";
import { queuedTakeUpChain } from "../test-utils/queued-jobs";
import { CLAIM_TTL_MS, jobQueueDB } from "../../modules/job-queue/db";
import { isWorkJobClaimed } from "../../modules/job-queue/work-claims";
import { retireWorkCompletionSnapshots } from "../../modules/job-queue/work-completions";
import { resolveDeferredWorkIdentity } from "../../modules/commitment-pooling/work-identity";
import { identifyWorkFile } from "../../modules/work/work-attachments";
import type { WorkJobPayload } from "../../types/job-queue";

// Test user address for scoped queue operations
const TEST_USER_ADDRESS = "0xTestUser123";

/**
 * Creates a mock File with arrayBuffer support for Node.js test environment.
 * Node's File class may not have arrayBuffer() method in all environments.
 */
function createMockFile(content: string, name: string, type: string): File {
  const blob = new Blob([content], { type });
  const file = new File([blob], name, { type });

  // Ensure arrayBuffer is available (polyfill for test environments)
  if (!file.arrayBuffer) {
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => {
        const reader = new FileReader();
        return new Promise<ArrayBuffer>((resolve, reject) => {
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = reject;
          reader.readAsArrayBuffer(blob);
        });
      },
    });
  }

  return file;
}

describe("modules/job-queue/db", () => {
  it("adds and retrieves a job, manages images URLs", async () => {
    // fake-indexeddb is already installed via setupTests
    // Polyfill URL.createObjectURL if missing
    if (!global.URL.createObjectURL) {
      (global.URL as unknown as Record<string, unknown>).createObjectURL = vi.fn(
        () => `blob:mock-${Math.random()}`
      );
      (global.URL as unknown as Record<string, unknown>).revokeObjectURL = vi.fn();
    }

    const mockFile = createMockFile("x", "x.jpg", "image/jpeg");

    const id = await jobQueueDB.addJob({
      kind: "work",
      payload: { media: [mockFile] },
      meta: { chainId: 11155111 },
      chainId: 11155111,
      userAddress: TEST_USER_ADDRESS,
    } as Parameters<typeof jobQueueDB.addJob>[0]);

    expect(typeof id).toBe("string");
    const job = await jobQueueDB.getJob(id);
    expect(job?.kind).toBe("work");
    expect(job?.userAddress).toBe(TEST_USER_ADDRESS.toLowerCase());

    const images = await jobQueueDB.getImagesForJob(id);
    expect(images.length).toBe(1);

    await jobQueueDB.deleteJob(id);
    const after = await jobQueueDB.getJob(id);
    expect(after).toBeUndefined();
  });

  it("keeps cached uploads but hides stale progress when edited work is requeued offline", async () => {
    const photo = createMockFile("photo", "photo.jpg", "image/jpeg");
    const { contentHash } = await identifyWorkFile(photo);
    const files = { [contentHash]: { attachmentId: "photo", contentHash, cid: "cid-photo" } };
    const requeue = async (media: File[], audioNotes: File[] = []) => {
      const uploadCheckpoint = { files, submittedAt: "2026-12-25", expectedHashes: [contentHash] };
      const id = await jobQueueDB.addJob({
        kind: "work",
        payload: { media, audioNotes, uploadCheckpoint },
        chainId: 11155111,
        userAddress: TEST_USER_ADDRESS,
      } as Parameters<typeof jobQueueDB.addJob>[0]);
      const job = await jobQueueDB.getJob(id);
      await jobQueueDB.deleteJob(id);
      // The draft's own checkpoint is left as it was.
      expect(uploadCheckpoint.expectedHashes).toEqual([contentHash]);
      expect(job?.payload).toMatchObject({ uploadCheckpoint: { files } });
      return (job?.payload as WorkJobPayload).uploadCheckpoint?.expectedHashes;
    };

    await expect(requeue([photo])).resolves.toEqual([contentHash]);
    const note = createMockFile("audio", "note.webm", "audio/webm");
    await expect(requeue([photo], [note])).resolves.toBeUndefined();
    const other = createMockFile("other", "photo.jpg", "image/jpeg");
    await expect(requeue([other])).resolves.toBeUndefined();
  });

  describe("Add and Send admission", () => {
    const owner = "0x1111111111111111111111111111111111111111" as const;
    const chainId = 42161;
    const proof = {
      commitmentId: 9n,
      clientEvidenceId: "proof-1",
      creditedContributors: [],
      gardenAddress: owner,
    };
    const send = { action: "submit", commitmentId: 9n, gardenAddress: owner } as const;

    async function setupAdmission() {
      const db = await jobQueueDB.init();
      onTestFinished(async () => {
        await db.jobs.where("userAddress").equals(owner).delete();
      });
      const deps = createJobQueueDependencies({
        store: jobQueueDB,
        executionClaims: {
          acquire: (jobId, scope) => acquireWorkJobs(scope ? [scope, jobId] : [jobId]),
        },
      });
      return { db, deps, queue: createJobQueue(deps) };
    }

    it("rolls back the proof when the send cannot be written", async () => {
      const { db, deps, queue } = await setupAdmission();
      const priorMediaCount = await db.job_images.count();
      const withPhoto = {
        ...proof,
        media: [createMockFile("photo bytes", "proof.jpg", "image/jpeg")],
      };
      const add = db.jobs.add.bind(db.jobs);
      const write = vi.spyOn(db.jobs, "add").mockImplementation((job) => {
        if (job.kind === "confirmation") throw new Error("Follower write failed");
        return add(job);
      });
      try {
        await expect(queue.addProofAndSend(withPhoto, owner, chainId)).rejects.toThrow(
          "Follower write failed"
        );
      } finally {
        write.mockRestore();
      }
      expect(await queue.getJobs(owner)).toEqual([]);
      expect(await db.job_images.count()).toBe(priorMediaCount);
      expect(deps.backgroundSync.request).not.toHaveBeenCalled();
    });

    it("commits one pair under concurrent admission and keeps the same IDs on retry", async () => {
      const { queue } = await setupAdmission();
      const [first, second] = await Promise.all([
        queue.addProofAndSend(proof, owner, chainId),
        queue.addProofAndSend(proof, owner, chainId),
      ]);
      expect(second).toEqual(first);
      const stored = await queue.getJobs(owner);
      expect(stored).toHaveLength(2);
      expect(stored.find((job) => job.id === first.followUpJobId)?.payload).toEqual({
        ...send,
        afterEvidenceJobId: first.proofJobId,
      });
    });

    it("stores proof photos, documents, and audio where the publisher reads them", async () => {
      const { queue } = await setupAdmission();
      const photo = createMockFile("photo bytes", "proof.jpg", "image/jpeg");
      const document = createMockFile("report bytes", "report.pdf", "application/pdf");
      const audio = createMockFile("audio bytes", "voice.webm", "audio/webm");
      const { proofJobId } = await queue.addProofAndSend(
        { ...proof, media: [photo, document], audioNotes: [audio] },
        owner,
        chainId
      );
      const media = (await jobQueueDB.getImagesForJob(proofJobId)).map(({ file }) => file);
      expect(media.map(({ name, type }) => ({ name, type }))).toEqual(
        [photo, document, audio].map(({ name, type }) => ({ name, type }))
      );
      await expect(Promise.all(media.map((file) => file.text()))).resolves.toEqual([
        "photo bytes",
        "report bytes",
        "audio bytes",
      ]);
      await jobQueueDB.deleteJob(proofJobId);
    });

    it("offers a standalone follow-up for a proof that already has a send on record", async () => {
      const { queue } = await setupAdmission();
      const proofJobId = await queue.addJob("evidence", proof, owner, { chainId });
      await jobQueueDB.amendJob(proofJobId, (job) => {
        job.payload = { ...proof, sendCheckpoint: { transactionHash: `0x${"ab".repeat(32)}` } };
      });
      await expect(queue.addProofAndSend(proof, owner, chainId)).resolves.toEqual({ proofJobId });
      expect(await queue.getJobs(owner)).toHaveLength(1);
    });

    it("keeps a previously queued send when the proof's follower would conflict", async () => {
      const { queue } = await setupAdmission();
      const standalone = await queue.addJob("confirmation", send, owner, { chainId });
      const admitted = await queue.addProofAndSend(proof, owner, chainId);
      const stored = await queue.getJobs(owner);
      expect(admitted.followUpJobId).toBeUndefined();
      expect(stored.map((job) => job.id).sort()).toEqual([standalone, admitted.proofJobId].sort());
      expect(stored.find((job) => job.id === standalone)?.payload).toEqual(send);
    });

    it.each([
      false,
      true,
    ])("serializes a proof upgrade against a standalone send (expired: %s)", async (expired) => {
      const { db, deps, queue } = await setupAdmission();
      const proofJobId = await queue.addJob("evidence", proof, owner, { chainId });
      const { promise: checking, resolve: checkStarted } = Promise.withResolvers<void>();
      const { promise: canSend, resolve: allowSend } = Promise.withResolvers<null>();
      vi.spyOn(deps.connectivity, "canSend").mockImplementationOnce(() => {
        checkStarted();
        return canSend;
      });
      const sender = { authMode: "passkey" } as TransactionSender;
      const running = queue.flush({ userAddress: owner, transactionSender: sender });
      await checking;
      try {
        if (expired) {
          expect(await db.execution_claims.update(proofJobId, { expiresAt: 0 })).toBe(1);
          await expect(queue.addProofAndSend(proof, owner, chainId)).resolves.toMatchObject({
            proofJobId,
            followUpJobId: expect.any(String),
          });
        } else {
          await expect(queue.addProofAndSend(proof, owner, chainId)).rejects.toThrow(
            "already-processing"
          );
        }
      } finally {
        allowSend(null);
        await running;
      }
      if (expired) {
        expect(deps.executors.execute).not.toHaveBeenCalled();
        expect((await queue.getJobs(owner)).map(({ kind }) => kind).sort()).toEqual([
          "confirmation",
          "evidence",
        ]);
      } else {
        expect(deps.executors.execute).toHaveBeenCalledExactlyOnceWith(
          proofJobId,
          expect.anything(),
          chainId,
          expect.anything()
        );
        expect(await queue.getJobs(owner)).toEqual([]);
      }
    });

    it.each([
      false,
      true,
    ])("serializes a proof upgrade against a discard (expired: %s)", async (expired) => {
      const { db, queue } = await setupAdmission();
      const proofJobId = await queue.addJob("evidence", proof, owner, { chainId });
      const { promise: checked, resolve: checkedForFollowers } = Promise.withResolvers<void>();
      const { promise: canDiscard, resolve: allowDiscard } = Promise.withResolvers<void>();
      const getJobs = jobQueueDB.getJobs.bind(jobQueueDB);
      const read = vi.spyOn(jobQueueDB, "getJobs").mockImplementationOnce(async (filter) => {
        const jobs = await getJobs(filter);
        checkedForFollowers();
        await canDiscard;
        return jobs;
      });
      onTestFinished(() => read.mockRestore());
      const discarding = queue.discardJob(proofJobId);
      const discardEnd = expired
        ? expect(discarding).rejects.toThrow("submission-ownership-changed")
        : expect(discarding).resolves.toBe(true);
      await checked;
      try {
        if (expired) {
          expect(await db.execution_claims.update(proofJobId, { expiresAt: 0 })).toBe(1);
          await expect(queue.addProofAndSend(proof, owner, chainId)).resolves.toMatchObject({
            proofJobId,
            followUpJobId: expect.any(String),
          });
        } else {
          await expect(queue.addProofAndSend(proof, owner, chainId)).rejects.toThrow(
            "already-processing"
          );
        }
      } finally {
        allowDiscard();
        await discardEnd;
      }
      const stored = await queue.getJobs(owner);
      if (expired) {
        expect(stored.map(({ kind }) => kind).sort()).toEqual(["confirmation", "evidence"]);
        expect(stored.find(({ kind }) => kind === "confirmation")?.payload).toEqual({
          ...send,
          afterEvidenceJobId: proofJobId,
        });
      } else expect(stored).toEqual([]);
    });

    it.each([
      { start: "proof", authMode: "passkey" },
      { start: "send", authMode: "passkey" },
      { start: "proof", authMode: "wallet" },
    ] as const)("plans direct Send Now from the $start with a $authMode", async ({
      start,
      authMode,
    }) => {
      const { deps, queue } = await setupAdmission();
      const proofJobId = await queue.addJob("evidence", proof, owner, { chainId });
      let followUpJobId: string;
      const admitPair = async () => {
        const admitted = await queue.addProofAndSend(proof, owner, chainId);
        followUpJobId = admitted.followUpJobId!;
      };
      if (start === "send") await admitPair();
      else {
        const getJobs = jobQueueDB.getJobs.bind(jobQueueDB);
        const read = vi.spyOn(jobQueueDB, "getJobs").mockImplementationOnce(async (filter) => {
          const stale = await getJobs(filter);
          expect(proofAndSendPair(stale, proofJobId)).toBeNull();
          await admitPair();
          return stale;
        });
        onTestFinished(() => read.mockRestore());
      }
      const sendSingle = vi.fn().mockResolvedValue({ hash: "0xsingle", sponsored: true });
      const sendAtomicBatch = vi.fn().mockResolvedValue({ hash: "0xbatch", sponsored: true });
      const sender = {
        authMode,
        supportsSponsorship: true,
        supportsBatching: false,
        canSendAtomicBatch: async () => authMode === "passkey",
        sendContractCall: sendSingle,
        sendAtomicBatch,
      } as unknown as TransactionSender;
      vi.mocked(deps.executors.execute).mockImplementation(async (_id, job, _chainId, sender) => {
        const { hash } = await sender.sendContractCall({
          address: owner,
          abi: [],
          functionName: job.kind === "evidence" ? "attachEvidence" : "submitForConfirmation",
          args: [],
        });
        return { status: "complete", txHash: hash };
      });
      const context = { transactionSender: sender, explicit: true };
      const first = await queue.processJob(
        start === "proof" ? proofJobId : followUpJobId!,
        context
      );
      expect(first).toMatchObject({
        success: true,
        txHash: authMode === "passkey" ? "0xbatch" : "0xsingle",
      });
      const calls = ["attachEvidence", "submitForConfirmation"];
      if (authMode === "passkey") {
        expect(sendSingle).not.toHaveBeenCalled();
        expect(sendAtomicBatch).toHaveBeenCalledOnce();
        expect(
          sendAtomicBatch.mock.calls[0]?.[0].map((call: ContractCall) => call.functionName)
        ).toEqual(calls);
      } else {
        expect(sendAtomicBatch).not.toHaveBeenCalled();
        expect(sendSingle).toHaveBeenCalledOnce();
        await expect(queue.processJob(followUpJobId!, context)).resolves.toMatchObject({
          success: true,
        });
        expect(sendSingle.mock.calls.map(([call]) => call.functionName)).toEqual(calls);
      }
      expect(await queue.getJobs(owner)).toEqual([]);
    });

    it("holds a stale flush after a late upload checkpoint rewrites its proof", async () => {
      const { deps, queue } = await setupAdmission();
      const proofJobId = await queue.addJob("evidence", proof, owner, { chainId });
      const oldProof = (await jobQueueDB.getJob(proofJobId))!;
      const { promise: snapshot, resolve: sawProof } = Promise.withResolvers<void>();
      const { promise: continueFlush, resolve: resumeFlush } = Promise.withResolvers<void>();
      const getJobs = jobQueueDB.getJobs.bind(jobQueueDB);
      const read = vi.spyOn(jobQueueDB, "getJobs").mockImplementationOnce(async (filter) => {
        const jobs = await getJobs(filter);
        sawProof();
        await continueFlush;
        return jobs;
      });
      onTestFinished(() => read.mockRestore());
      const sender = { authMode: "passkey" } as TransactionSender;
      const stale = queue.flush({ userAddress: owner, transactionSender: sender });
      await snapshot;
      try {
        const admitted = await queue.addProofAndSend(proof, owner, chainId);
        expect(admitted.proofJobId).toBe(proofJobId);
        expect(admitted.followUpJobId).toEqual(expect.any(String));
        // A publisher that started on the old row writes its upload checkpoint back.
        await jobQueueDB.updateJob({
          ...oldProof,
          meta: { ...oldProof.meta, evidenceUploads: { files: { bytes: { cid: "bafy-photo" } } } },
        });
      } finally {
        resumeFlush();
      }
      await expect(stale).resolves.toEqual({ processed: 0, skipped: 1, failed: 0 });
      expect(deps.executors.execute).not.toHaveBeenCalled();
      await expect(queue.flush({ userAddress: owner, transactionSender: sender })).resolves.toEqual(
        {
          processed: 2,
          skipped: 0,
          failed: 0,
        }
      );
    });
  });

  it("reads local and unexpired persisted claims without renewing or taking them", async () => {
    const db = await jobQueueDB.init();
    const id = "claimed-elsewhere";
    onTestFinished(() => db.execution_claims.delete(id));
    const release = claimWorkJobs([id])!;
    try {
      await expect(isWorkJobClaimed(id)).resolves.toBe(true);
      await expect(db.execution_claims.get(id)).resolves.toBeUndefined();
    } finally {
      release();
    }
    const lease = { id, token: "another-tab", expiresAt: Date.now() + CLAIM_TTL_MS };
    await db.execution_claims.put(lease);
    await expect(isWorkJobClaimed(id)).resolves.toBe(true);
    await expect(db.execution_claims.get(id)).resolves.toEqual(lease);
    await db.execution_claims.update(id, { expiresAt: 0 });
    await expect(isWorkJobClaimed(id)).resolves.toBe(false);
    await expect(db.execution_claims.get(id)).resolves.toEqual({ ...lease, expiresAt: 0 });
  });

  it("keeps the job lease available to the foreground owner when a competing planner cannot read", async () => {
    const { claim } = queuedTakeUpChain();
    const queue = createJobQueue(createJobQueueDependencies({ store: jobQueueDB }));
    const scope = claimScope(claim.userAddress, claim.payload);
    const foreground = (await acquireWorkJobs([scope]))!;
    const jobId = await queue.addJob(
      "claim",
      claim.payload,
      claim.userAddress,
      { chainId: claim.chainId },
      { wake: false }
    );
    const failure = new Error("could not read the queue");
    const read = vi.spyOn(jobQueueDB, "getJob").mockRejectedValueOnce(failure);
    const { promise: diagnosticStarted, resolve: sawAcquire } = Promise.withResolvers<void>();
    const { promise: canAcquire, resolve: continueAcquire } = Promise.withResolvers<void>();
    const acquire = jobQueueDB.acquireExecutionClaim.bind(jobQueueDB);
    const spy = vi.spyOn(jobQueueDB, "acquireExecutionClaim");
    let holdDiagnostic = true;
    spy.mockImplementation(async (ids, token) => {
      if (holdDiagnostic) {
        sawAcquire();
        await canAcquire;
      }
      return acquire(ids, token);
    });

    const diagnostic = queue
      .processJob(jobId, { transactionSender: null, explicit: true })
      .catch((error: unknown) => error);
    try {
      // Under the old behavior, the diagnostic took the local claim before reaching IndexedDB.
      await Promise.race([diagnostic, diagnosticStarted]);
      holdDiagnostic = false;
      await expect(
        queue.processJob(jobId, {
          transactionSender: { authMode: "passkey" } as TransactionSender,
          takeUpScope: scope,
          assertOwnership: foreground.assertOwned,
          explicit: true,
        })
      ).resolves.toMatchObject({ success: true });
    } finally {
      continueAcquire();
      await diagnostic;
      spy.mockRestore();
      read.mockRestore();
      await foreground.release();
      await jobQueueDB.deleteJob(jobId);
    }
    await expect(diagnostic).resolves.toBe(failure);
  });

  it("does not count a retained synced job as failed", async () => {
    const id = await jobQueueDB.addJob({
      kind: "approval",
      payload: {},
      meta: { chainId: 11155111 },
      chainId: 11155111,
      userAddress: TEST_USER_ADDRESS,
    } as Parameters<typeof jobQueueDB.addJob>[0]);

    await jobQueueDB.markJobFailed(id, "temporary network failure");
    await jobQueueDB.markJobSynced(id, "0xcompleted");

    const retained = await jobQueueDB.getJob(id);
    expect(retained?.synced).toBe(true);
    expect(retained?.lastError).toBeUndefined();
    await expect(jobQueueDB.getStats(TEST_USER_ADDRESS)).resolves.toMatchObject({
      pending: 0,
      failed: 0,
      synced: 1,
    });

    await jobQueueDB.deleteJob(id);
  });
});

describe("durable work admission", () => {
  const address = "0x123456789012345678901234567890123456789a" as const;
  const draft = (clientWorkId: string, chainId = 11155111, userAddress: string = address) =>
    ({
      kind: "work",
      chainId,
      userAddress,
      payload: { clientWorkId, feedback: "work", media: [] },
    }) as Parameters<typeof jobQueueDB.addJob>[0];
  it("admits concurrent submissions once despite account casing", async () => {
    const clientWorkId = crypto.randomUUID();
    const ids = await Promise.all([
      jobQueueDB.addJob(draft(clientWorkId)),
      jobQueueDB.addJob(draft(clientWorkId, 11155111, address.toUpperCase())),
    ]);
    expect(ids[0]).toBe(ids[1]);
    expect(await jobQueueDB.getJobs({ userAddress: address.toUpperCase() })).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: ids[0] })])
    );
  });
  it("retains completion after cleanup and permits the same id only in a different scope", async () => {
    const clientWorkId = crypto.randomUUID();
    const id = await jobQueueDB.addJob(draft(clientWorkId));
    await jobQueueDB.storeClientWorkIdMapping(clientWorkId, "0xcompleted", id);
    await jobQueueDB.deleteJob(id);
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60 * 24 * 60 * 60 * 1000);
    try {
      await jobQueueDB.cleanupOldMappings();
    } finally {
      now.mockRestore();
    }
    expect(await jobQueueDB.addJob(draft(clientWorkId))).toBe(id);
    expect(await jobQueueDB.getWorkCompletion(address, 11155111, clientWorkId)).toMatchObject({
      transactionHash: "0xcompleted",
    });
    expect(await jobQueueDB.addJob(draft(clientWorkId, 42161))).not.toBe(id);
  });
  it("allows only one claim token and prevents another token from releasing it", async () => {
    const id = crypto.randomUUID();
    expect(await jobQueueDB.acquireExecutionClaim([id], "first")).toBe(true);
    expect(await jobQueueDB.acquireExecutionClaim([id], "second")).toBe(false);
    await jobQueueDB.releaseExecutionClaim([id], "second");
    expect(await jobQueueDB.acquireExecutionClaim([id], "second")).toBe(false);
    await jobQueueDB.releaseExecutionClaim([id], "first");
    expect(await jobQueueDB.acquireExecutionClaim([id], "second")).toBe(true);
    await jobQueueDB.releaseExecutionClaim([id], "second");
  });
  it("keeps legacy hash mappings unresolved with durable evidence instead of inferring a completed account", async () => {
    const clientWorkId = crypto.randomUUID();
    const db = await jobQueueDB.init();
    await db.client_work_id_mappings.put({
      clientWorkId,
      attestationId: "0xlegacy",
      jobId: "removed-legacy-job",
      createdAt: Date.now(),
    });
    expect(await jobQueueDB.getWorkCompletion(address, 11155111, clientWorkId)).toBeUndefined();
    const id = await jobQueueDB.addJob(draft(clientWorkId));
    expect(await jobQueueDB.getJob(id)).toMatchObject({
      synced: false,
      meta: { legacyConfirmation: true },
      payload: { uploadCheckpoint: { transactionHash: "0xlegacy" } },
    });
  });
  it("does not let a repeated admission replace a newer broadcast checkpoint", async () => {
    const clientWorkId = crypto.randomUUID();
    const id = await jobQueueDB.addJob(draft(clientWorkId));
    const current = (await jobQueueDB.getJob(id))!;
    (current.payload as { uploadCheckpoint?: unknown }).uploadCheckpoint = {
      files: {},
      submittedAt: "2026-09-12",
      broadcast: { kind: "user-operation", hash: "0xnew" },
    };
    await jobQueueDB.updateJob(current);
    await jobQueueDB.addJob({
      ...draft(clientWorkId),
      payload: {
        clientWorkId,
        uploadCheckpoint: { files: {}, submittedAt: "2026-09-01", transactionHash: "0xold" },
      },
    });
    expect((await jobQueueDB.getJob(id))?.payload).toMatchObject({
      uploadCheckpoint: { broadcast: { kind: "user-operation", hash: "0xnew" } },
    });
  });
});

it("retains the receipt-confirmed card after queue and photo cleanup", async () => {
  const address = "0x1111111111111111111111111111111111111111" as const;
  const garden = "0x2222222222222222222222222222222222222222" as const;
  const work = {
    id: `0x${"ab".repeat(32)}`,
    gardenerAddress: address,
    gardenAddress: garden,
    actionUID: 1,
    title: "Planting",
    feedback: "Completed",
    metadata: '{"clientWorkId":"confirmed-copy"}',
    media: ["uploaded-photo"],
    createdAt: 1800000000,
    status: "pending" as const,
  };
  const id = await jobQueueDB.addJob({
    kind: "work",
    chainId: 11155111,
    userAddress: address,
    payload: {
      clientWorkId: "confirmed-copy",
      confirmedWork: work,
      gardenAddress: garden,
      actionUID: 1,
      feedback: "Completed",
    },
  });
  await jobQueueDB.storeClientWorkIdMapping("confirmed-copy", `0x${"cd".repeat(32)}`, id);
  const originalJob = (await jobQueueDB.getJob(id))!;
  await jobQueueDB.deleteJob(id);
  expect((await jobQueueDB.getWorkCompletion(address, 11155111, "confirmed-copy"))?.work).toEqual(
    work
  );
  expect(await jobQueueDB.getWorkCompletion(address, 42161, "confirmed-copy")).toBeUndefined();
  expect(await jobQueueDB.getWorkCompletion(garden, 11155111, "confirmed-copy")).toBeUndefined();
  const resolveConfirmed = () =>
    resolveDeferredWorkIdentity({
      clientWorkId: "confirmed-copy",
      caller: address,
      chainId: 11155111,
      garden,
      dependencies: { getWorksByGardener: async () => [] },
    });
  await expect(resolveConfirmed()).resolves.toEqual({ status: "resolved", workUID: work.id });
  // Real completion records in neighbouring account/chain scopes must not leak
  // through the live read that backs Your Work.
  for (const scope of [
    { userAddress: address, chainId: 42161 },
    { userAddress: garden, chainId: 11155111 },
  ]) {
    const otherId = await jobQueueDB.addJob({
      kind: "work",
      ...scope,
      payload: {
        clientWorkId: "confirmed-copy",
        gardenAddress: garden,
        actionUID: 1,
        feedback: "Other",
        confirmedWork: { ...work, gardenerAddress: scope.userAddress },
      },
    });
    await jobQueueDB.storeClientWorkIdMapping("confirmed-copy", "0xother", otherId);
    await jobQueueDB.deleteJob(otherId);
  }
  const observed = await new Promise<unknown>((resolve, reject) => {
    const subscription = jobQueueDB
      .observeWorkCompletions(address.toUpperCase(), 11155111)
      .subscribe({
        next: (rows) => {
          subscription.unsubscribe();
          resolve(rows);
        },
        error: (error) => {
          subscription.unsubscribe();
          reject(error);
        },
      });
  });
  expect(observed).toEqual([expect.objectContaining({ clientWorkId: "confirmed-copy", work })]);
  await retireWorkCompletionSnapshots(jobQueueDB, address.toUpperCase(), 11155111, [
    work.id.toUpperCase(),
  ]);
  expect(await jobQueueDB.getWorkCompletion(address, 11155111, "confirmed-copy")).toMatchObject({
    clientWorkId: "confirmed-copy",
    transactionHash: `0x${"cd".repeat(32)}`,
    workUID: work.id,
    gardenAddress: garden,
    indexedAt: expect.any(Number),
  });
  expect(
    (await jobQueueDB.getWorkCompletion(address, 11155111, "confirmed-copy"))?.work
  ).toBeUndefined();
  await expect(resolveConfirmed()).resolves.toEqual({ status: "resolved", workUID: work.id });
  expect((await jobQueueDB.getWorkCompletion(address, 42161, "confirmed-copy"))?.work).toEqual({
    ...work,
    gardenerAddress: address,
  });
  expect((await jobQueueDB.getWorkCompletion(garden, 11155111, "confirmed-copy"))?.work).toEqual({
    ...work,
    gardenerAddress: garden,
  });
  // A late duplicate completion write cannot restore a retired card.
  const db = await jobQueueDB.init();
  await db.jobs.put(originalJob);
  await jobQueueDB.storeClientWorkIdMapping("confirmed-copy", `0x${"cd".repeat(32)}`, id);
  expect(
    (await jobQueueDB.getWorkCompletion(address, 11155111, "confirmed-copy"))?.work
  ).toBeUndefined();
  await jobQueueDB.deleteJob(id);
});
