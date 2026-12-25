import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Job, WorkJobPayload } from "../../types/job-queue";

const analyticsMocks = vi.hoisted(() => ({
  addBreadcrumb: vi.fn(),
  track: vi.fn(),
}));

vi.mock("../../modules/app/error-tracking", () => ({
  addBreadcrumb: analyticsMocks.addBreadcrumb,
}));

vi.mock("../../modules/app/posthog", () => ({
  track: analyticsMocks.track,
}));

vi.mock("../../modules/data/ipfs", () => ({
  getIpfsInitStatus: () => ({
    status: "initialized",
    error: null,
    clientReady: true,
  }),
}));

vi.mock("../../utils/storage/quota", () => ({
  getStorageQuota: async () => ({
    used: 1_000,
    quota: 10_000,
    percentUsed: 10,
    isLow: false,
    isCritical: false,
  }),
}));

import {
  trackJobCreated,
  trackJobDiscarded,
  trackJobPermanentlyFailed,
  trackJobProcessed,
  trackJobProcessingError,
  trackJobSkipped,
  trackJobStarted,
  trackQueuedUploadFinished,
  trackQueuedUploadStarted,
  trackStorageWarning,
  trackUploadPreparation,
} from "../../modules/job-queue/job-analytics";

const userAddress = "0x1111111111111111111111111111111111111111";
const gardenAddress = "0x2222222222222222222222222222222222222222";
const transactionHash = `0x${"3".repeat(64)}`;

const job: Job<WorkJobPayload> = {
  id: "job-1",
  kind: "work",
  payload: {
    actionUID: 42,
    feedback: "done",
    gardenAddress,
  },
  createdAt: 1,
  attempts: 5,
  synced: false,
  chainId: 11155111,
  userAddress,
  lastError: `failed for ${gardenAddress}`,
};

const forbiddenPropertyNames = new Set([
  "breadcrumbs",
  "error",
  "garden_address",
  "job_id",
  "last_error",
  "session_id",
  "tx_hash",
  "user_address",
]);

function collectPropertyNames(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(collectPropertyNames);
  if (!value || typeof value !== "object") return [];

  return Object.entries(value).flatMap(([key, child]) => [key, ...collectPropertyNames(child)]);
}

describe("job queue analytics privacy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("emits only non-identifying lifecycle properties without a session ID", async () => {
    trackJobCreated("work", true, 11155111);
    await trackJobProcessingError(job, 50, 11155111, 5, new Error(`failed for ${gardenAddress}`));
    trackJobPermanentlyFailed(job);
    trackJobProcessed("work", 50, 2);
    trackUploadPreparation({ type: "started", kind: "work", attempt: 1 });
    trackUploadPreparation({
      type: "finished",
      kind: "work",
      attempt: 1,
      result: "blocked",
      durationMs: 1_700,
      reason: "NotGardenMember",
    });
    trackUploadPreparation({ type: "retry-scheduled", kind: "work", attempt: 1, delayMs: 30_000 });

    expect(analyticsMocks.track).toHaveBeenCalledTimes(7);
    for (const [, properties, options] of analyticsMocks.track.mock.calls) {
      const propertyNames = collectPropertyNames(properties);
      expect(propertyNames.filter((key) => forbiddenPropertyNames.has(key))).toEqual([]);
      expect(JSON.stringify(properties)).not.toContain(userAddress);
      expect(JSON.stringify(properties)).not.toContain(gardenAddress);
      expect(JSON.stringify(properties)).not.toContain(transactionHash);
      expect(options).toEqual({ includeSessionId: false });
    }
  });

  it("names the failure's error family so cancellations and wallet faults read apart", async () => {
    await trackJobProcessingError(
      job,
      50,
      11155111,
      5,
      new Error(`User rejected the request.\n  from: ${userAddress}`)
    );
    trackJobPermanentlyFailed({ ...job, lastError: "Connector not connected." });

    const [[, failed], [, permanentlyFailed]] = analyticsMocks.track.mock.calls;
    expect(failed).toMatchObject({ parsed_error_family: "UserRejected" });
    expect(permanentlyFailed).toMatchObject({ parsed_error_family: "WalletSessionUnavailable" });
    expect(JSON.stringify(failed)).not.toContain(userAddress);
  });

  it("names background preparation's start, answer and retry, with the try and its timing", () => {
    trackUploadPreparation({ type: "started", kind: "approval", attempt: 3 });
    trackUploadPreparation({
      type: "finished",
      kind: "work",
      attempt: 2,
      result: "retry-later",
      durationMs: 40_000,
    });
    trackUploadPreparation({ type: "retry-scheduled", kind: "work", attempt: 2, delayMs: 60_000 });

    expect(
      analyticsMocks.track.mock.calls.map(([event, properties]) => [event, properties])
    ).toEqual([
      ["upload_preparation_started", { job_kind: "approval", attempt: 3 }],
      [
        "upload_preparation_finished",
        { job_kind: "work", attempt: 2, result: "retry-later", duration_ms: 40_000 },
      ],
      ["upload_preparation_retry_scheduled", { job_kind: "work", attempt: 2, delay_ms: 60_000 }],
    ]);
  });

  it("names each send's start and every end that sent nothing by a code, never a message (PRD-1495)", () => {
    trackJobStarted("work", 2, { explicit: true, confirming: false });
    trackJobSkipped("work", "awaiting-confirmation", { explicit: false, started: true });
    // A reason can come from an error: anything that is not a plain code is named `other`.
    trackJobSkipped("approval", `failed for ${gardenAddress}`, { explicit: true, started: false });
    trackJobSkipped("work", "backoff_12s", { explicit: false, started: false });
    trackQueuedUploadStarted({
      attemptId: "tap-1",
      scope: "all",
      itemCount: 3,
      authMode: "passkey",
    });
    trackQueuedUploadFinished({
      attemptId: "tap-2",
      scope: "selected",
      status: "failed",
      sent: 0,
      flagged: 1,
      durationMs: 9_000,
      authMode: "wallet",
      error: new Error(`User rejected the request.\n  from: ${userAddress}`),
    });

    expect(
      analyticsMocks.track.mock.calls.map(([event, properties]) => [event, properties])
    ).toEqual([
      ["offline_job_started", { job_kind: "work", attempt: 2, explicit: true, confirming: false }],
      [
        "offline_job_skipped",
        { job_kind: "work", reason: "awaiting-confirmation", explicit: false, started: true },
      ],
      [
        "offline_job_skipped",
        { job_kind: "approval", reason: "other", explicit: true, started: false },
      ],
      [
        "offline_job_skipped",
        { job_kind: "work", reason: "backoff", explicit: false, started: false },
      ],
      [
        "queued_upload_started",
        { attempt_id: "tap-1", scope: "all", item_count: 3, auth_mode: "passkey" },
      ],
      [
        "queued_upload_finished",
        {
          attempt_id: "tap-2",
          scope: "selected",
          status: "failed",
          sent: 0,
          flagged: 1,
          duration_ms: 9_000,
          auth_mode: "wallet",
          parsed_error_family: "UserRejected",
        },
      ],
    ]);
    for (const [, properties, options] of analyticsMocks.track.mock.calls) {
      expect(JSON.stringify(properties)).not.toContain(userAddress);
      expect(JSON.stringify(properties)).not.toContain(gardenAddress);
      expect(options).toEqual({ includeSessionId: false });
    }
  });

  it("keeps queue breadcrumbs free of local job and address identifiers", () => {
    trackJobCreated("work", true, 11155111);

    for (const [, properties] of analyticsMocks.addBreadcrumb.mock.calls) {
      expect(collectPropertyNames(properties)).not.toContain("job_id");
      expect(collectPropertyNames(properties)).not.toContain("garden_address");
      expect(JSON.stringify(properties)).not.toContain(userAddress);
      expect(JSON.stringify(properties)).not.toContain(gardenAddress);
    }
  });

  it("suppresses session IDs on storage-health events", () => {
    trackStorageWarning(
      "work",
      {
        used: 9_500,
        quota: 10_000,
        percentUsed: 95,
        isLow: true,
        isCritical: true,
      },
      true
    );

    expect(analyticsMocks.track).toHaveBeenCalledWith(
      "job_queue_storage_critical",
      expect.any(Object),
      { includeSessionId: false }
    );
  });

  // PRD-1478: a thrown-away job says what it was and after what, never whose or which.
  it("records a discarded job by its kind, tries and error family alone", () => {
    trackJobDiscarded(
      {
        id: "job-secret",
        kind: "commitment",
        payload: { title: "a request" },
        userAddress: "0x1111111111111111111111111111111111111111",
        chainId: 42161,
        createdAt: 1,
        attempts: 1,
        synced: false,
        lastError: "TimeoutError: The request took too long to respond.",
      } as Job,
      "discarded"
    );

    const [event, properties, options] = analyticsMocks.track.mock.calls.at(-1)!;
    expect(event).toBe("offline_job_discarded");
    expect(options).toEqual({ includeSessionId: false });
    expect(properties).toMatchObject({
      job_kind: "commitment",
      reason: "discarded",
      attempts: 1,
      chain_id: 42161,
    });
    expect(JSON.stringify(properties)).not.toMatch(/job-secret|0x1111|a request|too long/);
    expect(typeof (properties as { parsed_error_family?: unknown }).parsed_error_family).toBe(
      "string"
    );
  });
});
