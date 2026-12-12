/** @vitest-environment happy-dom */

import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import { commitmentPoolingKeys } from "../../../config/query-keys/commitment-pooling";
import enMessages from "../../../i18n/en.json";
import { toastService } from "../../../components/Toast/toast.service";
import {
  proofSendKey,
  settleProofSend,
  useProofSend,
} from "../../../hooks/client-ui/commitment/proofSend";
import { usePendingProofConsent } from "../../../hooks/client-ui/commitment/usePendingProof";
import { useProofComposerController } from "../../../hooks/client-ui/commitment/useProofComposerController";
import { useSubmissionFlowController } from "../../../hooks/client-ui/submission/useSubmissionFlowController";
import type { CommitmentJobVariables } from "../../../hooks/commitment-pooling/useCommitmentJobs";
import type { CommitmentProofDraftHandle } from "../../../hooks/commitment-pooling/useCommitmentProofDraft";
import { logger } from "../../../modules/app/logger";
import {
  DEMO_CHAIN_ID,
  DEMO_GARDEN,
  EDU,
  MARIA,
  TUNDE,
} from "../../../modules/commitment-pooling/demo/demo-builders";
import type { ProofDraftRepository } from "../../../modules/commitment-pooling/proof-draft-repository";
import type {
  CommitmentCycleRecord,
  CommitmentDetail,
  CommitmentPoolRecord,
} from "../../../modules/commitment-pooling/types";
import { jobQueueEventBus } from "../../../modules/job-queue/event-bus";
import {
  commitmentProofDraftKey,
  useCommitmentProofDraftStore,
} from "../../../stores/useCommitmentProofDraftStore";
import type { Address } from "../../../types/domain";
import { UploadPolicyCancelledError } from "../../../modules/work/upload-policy";
import { uploadConsent } from "../../test-utils/upload-policy";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithProviders } from "../../test-utils/render-helpers";
import type { Job } from "../../../types/job-queue";
import {
  availableCapability,
  commitmentDetailFixture,
  commitmentFixture,
  contributorFixture,
  cycleFixture,
  poolFixture,
} from "../../test-utils/commitment-pooling-fixtures";

type Enqueue = (input: CommitmentJobVariables) => Promise<string>;
type Prepared = { files: File[]; rejectedCount: number };

// Amara-style lead with a teammate, on an offer someone took up: the chain can
// reach its confirmer, so Add and Send is a real choice once the proof lands.
const detail = commitmentDetailFixture({
  commitment: commitmentFixture({
    commitmentId: 1001n,
    creator: TUNDE,
    leadProvider: TUNDE,
    counterparty: EDU,
    counterpartyKind: "INDIVIDUAL",
    providerGarden: DEMO_GARDEN,
    derivedState: "ACTIVE",
  }),
  contributors: [
    contributorFixture({ commitmentId: 1001n, contributor: TUNDE, isLead: true }),
    contributorFixture({ commitmentId: 1001n, contributor: MARIA, isLead: false }),
  ],
});

const mocks = vi.hoisted(() => ({
  viewer: null as Address | null,
  isOnline: true,
  query: {
    detail: null as CommitmentDetail | null,
    isLoading: false,
    isError: false,
    refetch: vi.fn(async () => undefined),
    availability: { status: "unknown-chain" } as {
      status: "available" | "unknown-chain";
      capability?: typeof availableCapability;
    },
  },
  pool: null as CommitmentPoolRecord | null,
  cycle: null as CommitmentCycleRecord | null,
  metadata: null as { version: 1; title: string } | null,
  enqueue: vi.fn<Enqueue>(),
  consent: vi.fn(),
  amendJob: vi.fn<(id: string, amend: (job: Job) => void) => Promise<void>>(),
  sendQueued: vi.fn(async (_input: { jobId: string; commitmentId: bigint }) => "landed"),
  jobsPending: false,
  sendsFromTap: true,
  realDraft: false,
  retrySave: vi.fn(),
  draft: {
    key: "proof-key",
    saved: undefined,
    savedFiles: { media: [], audioNotes: [] },
    isRestored: true,
    restoration: "restored",
    retryRestore: vi.fn(),
    persistence: null,
    saveSnapshot: vi.fn(async () => true),
    clear: vi.fn(async () => undefined),
  } as CommitmentProofDraftHandle,
  prepare: vi.fn<(files: File[]) => Promise<Prepared>>(),
  cleanup: vi.fn(),
  previewUrl: vi.fn((file: File) => `blob:${file.name}`),
  recordingComplete: null as ((file: File) => void) | null,
  getJobs: vi.fn(async () => [] as Job[]),
  toasts: {
    adding: vi.fn(),
    confirming: vi.fn(),
    added: vi.fn(),
    savedOffline: vi.fn(),
    notAdded: vi.fn(),
    takingLonger: vi.fn(),
    couldNotAdd: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock("../../../hooks/app/useOnlineStatus", () => ({
  useOnlineStatus: () => mocks.isOnline,
}));

vi.mock("../../../hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => mocks.viewer,
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentPooling", () => ({
  useCommitment: () => mocks.query,
  useCommitmentPool: () => ({ pool: mocks.pool }),
  useCommitmentCycle: () => ({ cycle: mocks.cycle }),
}));

vi.mock("../../../hooks/commitment-pooling/useProtocolPool", () => ({
  useProtocolPool: () => ({ isRegistered: false, rootGarden: null }),
}));

vi.mock("../../../hooks/garden/useGardenRecord", () => ({
  useGardenRecord: () => ({ data: null }),
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentMetadata", () => ({
  useCommitmentMetadataFor: () => mocks.metadata,
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentJobs", () => ({
  useCommitmentJobs: () => ({
    enqueue: mocks.enqueue,
    sendQueued: mocks.sendQueued,
    isPending: mocks.jobsPending,
    error: null,
    viewer: mocks.viewer,
    sendsFromTap: mocks.sendsFromTap,
  }),
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentProofDraft", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../hooks/commitment-pooling/useCommitmentProofDraft")
    >();
  return {
    ...actual,
    useCommitmentProofDraft: (input: Parameters<typeof actual.useCommitmentProofDraft>[0]) =>
      mocks.realDraft ? actual.useCommitmentProofDraft(input) : mocks.draft,
    useProofDraftSync: (...input: Parameters<typeof actual.useProofDraftSync>) =>
      mocks.realDraft
        ? actual.useProofDraftSync(...input)
        : { isRestored: mocks.draft.isRestored, persistence: "saved", retrySave: mocks.retrySave },
  };
});

vi.mock("../../../hooks/utils/useAudioRecording", () => ({
  useAudioRecording: (input: { onRecordingComplete: (file: File) => void }) => {
    mocks.recordingComplete = input.onRecordingComplete;
    return { isRecording: false, elapsed: 0, toggle: vi.fn() };
  },
}));

vi.mock("../../../modules/work/media-processing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../modules/work/media-processing")>();
  return { ...actual, prepareMediaForUpload: (files: File[]) => mocks.prepare(files) };
});

vi.mock("../../../modules/job-queue/media-resource-manager", () => ({
  mediaResourceManager: {
    cleanupUrls: mocks.cleanup,
    getOrCreateUrl: mocks.previewUrl,
  },
}));

vi.mock("../../../modules/job-queue/db", () => ({
  jobQueueDB: { amendJob: mocks.amendJob },
}));

vi.mock("../../../modules/job-queue/default-instance", () => ({
  jobQueue: { getJobs: mocks.getJobs },
}));

vi.mock("../../../hooks/work/useUploadPolicy", () => ({
  useUploadPolicy: () => ({ request: mocks.consent, prompt: null }),
}));

vi.mock("../../../components/Toast/presets/proof", () => ({
  createProofToasts: () => mocks.toasts,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sendQueued.mockResolvedValue("landed");
  mocks.getJobs.mockResolvedValue([]);
  mocks.consent.mockResolvedValue(uploadConsent(TUNDE));
  mocks.viewer = TUNDE;
  mocks.isOnline = true;
  mocks.query.detail = detail;
  mocks.query.isLoading = false;
  mocks.query.isError = false;
  mocks.query.availability = { status: "available", capability: availableCapability };
  mocks.pool = poolFixture();
  mocks.cycle = cycleFixture({ state: "OPEN" });
  mocks.metadata = { version: 1, title: "Restore the tool shed" };
  mocks.jobsPending = false;
  mocks.sendsFromTap = true;
  mocks.realDraft = false;
  vi.spyOn(logger, "error").mockImplementation(() => undefined);
  useCommitmentProofDraftStore.setState({ drafts: {} });
  mocks.draft = {
    key: "proof-key",
    saved: undefined,
    savedFiles: { media: [], audioNotes: [] },
    isRestored: true,
    restoration: "restored",
    retryRestore: vi.fn(),
    persistence: null,
    saveSnapshot: vi.fn(async () => true),
    clear: vi.fn(async () => undefined),
  };
  mocks.prepare.mockImplementation(async (files) => ({ files, rejectedCount: 0 }));
  // A wallet send that lands: admitted, signed, confirmed.
  mocks.enqueue.mockImplementation(async ({ report }) => {
    report?.({ stage: "admitted", jobId: "job-1" });
    report?.({ stage: "wallet" });
    report?.({ stage: "confirming", txHash: "0x123" });
    report?.({ stage: "landed", txHash: "0x123" });
    return "job-1";
  });
});

const onOpenYourWork = vi.fn();
const renderController = (draftRepository?: ProofDraftRepository, queryClient?: QueryClient) =>
  renderHookWithProviders(
    () =>
      useProofComposerController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
        onOpenYourWork,
        ...(draftRepository ? { draftRepository } : {}),
      }),
    { queryClient }
  );

/** A controller with something to send, as Review has it. */
function readyToSend() {
  const rendered = renderController();
  act(() => rendered.result.current.setNote("Posts replaced"));
  return rendered;
}

describe("useProofComposerController", () => {
  // The promise's view of a proof on its way outlives any one screen.
  afterEach(() => {
    settleProofSend(proofSendKey(DEMO_CHAIN_ID, 1001n, TUNDE), { landed: false });
    vi.restoreAllMocks();
  });

  it("resolves the status ladder and keeps availability first", () => {
    mocks.query.availability = { status: "unknown-chain" };
    const { result, rerender } = renderController();
    expect(result.current.status).toBe("unavailable");

    mocks.query.availability = { status: "available", capability: availableCapability };
    mocks.query.isLoading = true;
    rerender();
    expect(result.current.status).toBe("loading");

    mocks.query.isLoading = false;
    mocks.query.isError = true;
    rerender();
    expect(result.current.status).toBe("error");

    mocks.query.isError = false;
    mocks.viewer = EDU;
    mocks.query.detail = commitmentDetailFixture({
      commitment: detail.commitment,
      contributors: [],
    });
    rerender();
    expect(result.current.status).toBe("notYours");

    mocks.viewer = TUNDE;
    mocks.query.detail = commitmentDetailFixture({
      commitment: commitmentFixture({
        commitmentId: 1001n,
        leadProvider: TUNDE,
        derivedState: "READY_FOR_CONFIRMATION",
      }),
    });
    rerender();
    expect(result.current.status).toBe("closed");
  });

  it("points the lead to confirmation after the first support proof while garden work stays open", () => {
    const { result, rerender } = renderController();
    expect(result.current.status).toBe("ready");

    const commitment = commitmentFixture({
      ...detail.commitment,
      derivedState: "EVIDENCE_SUBMITTED",
      evidenceCount: 1,
    });
    mocks.query.detail = { ...detail, commitment };
    rerender();
    expect(result.current.status).toBe("proofIn");

    mocks.query.detail = {
      ...detail,
      commitment: { ...commitment, commitmentType: "DOMAIN_IMPACT" },
    };
    rerender();
    expect(result.current.status).toBe("ready");
  });

  it("keeps proof in after Add and Send while its confirmation is queued", async () => {
    mocks.query.detail = {
      ...detail,
      commitment: { ...detail.commitment, derivedState: "EVIDENCE_SUBMITTED", evidenceCount: 1 },
    };
    mocks.getJobs.mockResolvedValue([
      {
        id: "send-1",
        kind: "confirmation",
        chainId: DEMO_CHAIN_ID,
        payload: { action: "submit", commitmentId: 1001n, afterEvidenceJobId: "proof-1" },
        userAddress: TUNDE,
        createdAt: 1,
        attempts: 0,
        synced: false,
      },
    ]);
    const queryClient = createTestQueryClient();
    const { result } = renderController(undefined, queryClient);

    expect(result.current.status).toBe("proofIn");
    expect(result.current.canSendForConfirmation).toBe(false);
    await waitFor(() =>
      expect(queryClient.getQueryState(commitmentPoolingKeys.queueState(TUNDE))?.status).toBe(
        "success"
      )
    );
    expect(result.current.canSendForConfirmation).toBe(false);

    mocks.getJobs.mockResolvedValue([]);
    act(() => {
      jobQueueEventBus.emit("queue:sync-completed", {
        result: { processed: 0, failed: 0, skipped: 0 },
      });
    });
    await waitFor(() => expect(result.current.canSendForConfirmation).toBe(true));
    expect(result.current.status).toBe("proofIn");
  });

  it("defaults credit visibly to the signed-in roster member", () => {
    const { result } = renderController();
    expect(result.current.status).toBe("ready");
    expect(result.current.roster).toEqual([
      { address: TUNDE, isLead: true },
      { address: MARIA, isLead: false },
    ]);
    expect(result.current.leads).toBe(true);
    expect(result.current.credited).toEqual([TUNDE]);

    act(() => result.current.toggleCredit(MARIA));
    expect(result.current.credited).toEqual([TUNDE, MARIA]);

    act(() => result.current.toggleCredit(TUNDE));
    expect(result.current.credited).toEqual([MARIA]);
  });

  it("prepares supported files, reports rejections, and accepts recorded audio", async () => {
    const accepted = new File(["photo"], "garden.jpg", { type: "image/jpeg" });
    const audio = new File(["audio"], "note.webm", { type: "audio/webm" });
    mocks.prepare.mockResolvedValue({ files: [accepted], rejectedCount: 2 });
    const { result } = renderController();

    await act(async () => {
      await expect(result.current.pick([accepted])).resolves.toEqual({
        rejectedCount: 2,
        droppedCount: 0,
      });
    });
    expect(result.current.media).toEqual([accepted]);
    expect(result.current.imageUrls).toEqual(["blob:garden.jpg"]);

    act(() => result.current.removeMedia(0));
    expect(result.current.media).toEqual([]);

    act(() => mocks.recordingComplete?.(audio));
    expect(result.current.audioNotes).toEqual([audio]);
    expect(result.current.readiness("details")).toEqual({ canAdvance: true, reason: null });

    act(() => result.current.removeAudio(0));
    expect(result.current.audioNotes).toEqual([]);

    await act(async () => {
      await expect(result.current.pick(null)).resolves.toEqual({ rejectedCount: 0 });
    });

    // Two picks at once (the camera's photos, then the phone camera's): the proof stays busy
    // until the last one is ready, so it cannot be sent without the slower pick's photos.
    const ready: Array<() => void> = [];
    mocks.prepare.mockImplementation(
      (files) => new Promise((resolve) => ready.push(() => resolve({ files, rejectedCount: 0 })))
    );
    let first: Promise<unknown> = Promise.resolve();
    let second: Promise<unknown> = Promise.resolve();
    act(() => {
      first = result.current.pick([accepted]);
      second = result.current.pick([accepted]);
    });
    expect(result.current.isProcessing).toBe(true);
    await act(async () => {
      ready[1]();
      await second;
    });
    expect(result.current.isProcessing).toBe(true);
    await act(async () => {
      ready[0]();
      await first;
    });
    expect(result.current.isProcessing).toBe(false);
  });

  it("keeps what fits from a pick that would take the proof past five documents", async () => {
    const pdf = (name: string) => new File(["%PDF-1.7"], name, { type: "application/pdf" });
    const four = ["a", "b", "c", "d"].map((name) => pdf(`${name}.pdf`));
    const fifth = pdf("e.pdf");
    const { result } = renderController();

    await act(async () => {
      await expect(result.current.pick(four)).resolves.toEqual({
        rejectedCount: 0,
        droppedCount: 0,
      });
    });
    // Whatever is queued is uploaded, so a sixth is left out rather than published and dropped,
    // while the fifth picked beside it still fits.
    await act(async () => {
      await expect(result.current.pick([fifth, pdf("f.pdf")])).resolves.toEqual({
        rejectedCount: 0,
        droppedCount: 1,
      });
    });
    expect(result.current.media).toEqual([...four, fifth]);
  });

  it("leaves out a voice note that would take the proof past 50 MB", async () => {
    const sized = (name: string, type: string, size: number) => {
      const file = new File(["x"], name, { type });
      Object.defineProperty(file, "size", { value: size });
      return file;
    };
    const mib = 1024 * 1024;
    const full = ["a", "b", "c", "d", "e"].map((name) =>
      sized(`${name}.pdf`, "application/pdf", 10 * mib)
    );
    const { result } = renderController();

    await act(async () => {
      await expect(result.current.pick(full)).resolves.toEqual({
        rejectedCount: 0,
        droppedCount: 0,
      });
    });
    const error = vi.spyOn(toastService, "error");
    act(() => mocks.recordingComplete?.(sized("note.webm", "audio/webm", mib)));
    expect(result.current.audioNotes).toEqual([]);
    // The limits are the toast's message, so it adds no "Try again" that this note cannot pass.
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ message: enMessages["app.garden.attachments.invalid"] })
    );
    error.mockRestore();
  });

  it("keeps the draft and queues neither act if upload consent is canceled", async () => {
    const { result } = renderController();
    act(() => {
      result.current.setNote("Beds cleared");
      result.current.setSendToo(true);
    });
    mocks.consent.mockRejectedValueOnce(new UploadPolicyCancelledError());

    await act(async () => {
      await expect(result.current.submit()).resolves.toBe(false);
    });

    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(mocks.draft.clear).not.toHaveBeenCalled();
    expect(result.current.note).toBe("Beds cleared");
    await act(async () => {
      await expect(result.current.submit()).resolves.toBe(true);
    });
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
  });

  it("sends one sparse payload and lets go of the draft once the queue holds it", async () => {
    const { result } = renderController();
    act(() => {
      result.current.setNote("  Beds cleared  ");
      result.current.toggleCredit(MARIA);
    });

    await act(async () => {
      await expect(result.current.submit()).resolves.toBe(true);
    });

    expect(mocks.enqueue).toHaveBeenCalledWith({
      act: "evidence",
      report: expect.any(Function),
      payload: {
        clientEvidenceId: result.current.clientEvidenceId,
        commitmentId: 1001n,
        creditedContributors: [TUNDE, MARIA],
        gardenAddress: DEMO_GARDEN,
        uploadConsent: uploadConsent(TUNDE),
        note: "Beds cleared",
      },
    });
    expect(mocks.draft.clear).toHaveBeenCalledTimes(1);
    expect(result.current.landing).toBe("sending");
    expect(mocks.toasts.added).toHaveBeenCalledWith({ sent: false, leads: true });
  });

  it("reaches the queue through the shared Review stage with the same payload, and moving stages leaves the draft alone", async () => {
    mocks.realDraft = true;
    const repository: ProofDraftRepository = {
      load: vi.fn(async () => []),
      save: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
      previewUrls: () => [],
      revoke: () => undefined,
    };
    const leave = vi.fn();
    const { result } = renderHookWithProviders(() => {
      const controller = useProofComposerController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
        onOpenYourWork,
        draftRepository: repository,
      });
      const flow = useSubmissionFlowController({
        kind: "evidence",
        controller,
        commitmentId: 1001n,
        leave,
        promiseTitle: "Restore the tool shed",
      });
      return { controller, flow };
    });
    await waitFor(() => expect(result.current.controller.draftPersistence).toBe("saved"));
    act(() => result.current.controller.setNote("  Beds cleared  "));
    await waitFor(() => expect(result.current.controller.draftPersistence).toBe("saved"));
    const key = commitmentProofDraftKey({
      chainId: DEMO_CHAIN_ID,
      viewer: TUNDE,
      commitmentId: 1001n,
    });
    const saved = useCommitmentProofDraftStore.getState().drafts[key];
    // The draft's record keeps its shape and keys, so a draft saved before this flow still reads.
    expect(Object.keys(saved).sort()).toEqual([
      "clientEvidenceId",
      "credited",
      "files",
      "garden",
      "links",
      "note",
      "updatedAt",
    ]);
    // No files yet, so no count is written: Your Work reads such a draft as holding none.
    expect(saved).toMatchObject({
      note: "  Beds cleared  ",
      links: [],
      credited: null,
      garden: DEMO_GARDEN,
      files: undefined,
    });

    expect(result.current.flow.stage).toBe("media");
    act(() => result.current.flow.forward?.run());
    act(() => result.current.flow.forward?.run());
    expect(result.current.flow.stage).toBe("review");
    expect(result.current.flow.forward?.labelId).toBe("app.proof.submit");
    // Moving through the stages wrote nothing: the record is the same one.
    expect(useCommitmentProofDraftStore.getState().drafts[key]).toBe(saved);
    expect(repository.save).not.toHaveBeenCalled();

    await act(async () => {
      result.current.flow.forward?.run();
    });

    await waitFor(() => expect(mocks.enqueue).toHaveBeenCalledOnce());
    expect(mocks.enqueue).toHaveBeenCalledWith({
      act: "evidence",
      report: expect.any(Function),
      payload: {
        clientEvidenceId: saved.clientEvidenceId,
        commitmentId: 1001n,
        uploadConsent: uploadConsent(TUNDE),
        creditedContributors: [TUNDE],
        gardenAddress: DEMO_GARDEN,
        note: "Beds cleared",
      },
    });
    await waitFor(() => expect(repository.clear).toHaveBeenCalledWith(key));
    expect(result.current.controller.landing).toBe("sending");
    expect(leave).not.toHaveBeenCalled();
  });

  it("hands over to the promise once signed, never while the prompt is open", async () => {
    let sign!: () => void;
    mocks.enqueue.mockImplementation(async ({ report }) => {
      report?.({ stage: "admitted", jobId: "job-1" });
      report?.({ stage: "wallet" });
      await new Promise<void>((resolve) => {
        sign = resolve;
      });
      report?.({ stage: "confirming", txHash: "0x123" });
      report?.({ stage: "landed", txHash: "0x123" });
      return "job-1";
    });
    const { result } = readyToSend();
    // What the promise hears about this proof while it sends.
    const onItsWay = renderHook(() => useProofSend(proofSendKey(DEMO_CHAIN_ID, 1001n, TUNDE)));
    let pending!: Promise<boolean>;
    act(() => {
      pending = result.current.submit();
    });

    // Admitted and asking: the proof is safe in the queue, and the page stays still.
    await waitFor(() => expect(mocks.draft.clear).toHaveBeenCalledOnce());
    expect(result.current.landing).toBeNull();
    expect(result.current.status).toBe("ready");
    expect(onItsWay.result.current).toBeNull();
    expect(mocks.toasts.adding).toHaveBeenCalledWith({ sendToo: false });
    // A second tap while the prompt is open never sends twice.
    await act(async () => {
      await expect(result.current.submit()).resolves.toBe(false);
    });

    await act(async () => {
      sign();
      await pending;
    });
    expect(result.current.landing).toBe("sending");
    expect(mocks.toasts.confirming).toHaveBeenCalledOnce();
    expect(mocks.enqueue).toHaveBeenCalledOnce();
    // Landed: the promise keeps saying so until its record counts the proof.
    expect(onItsWay.result.current).toMatchObject({
      contents: { words: true, photos: 0 },
      landed: true,
    });
  });

  it("stays on Review with the draft when the queue never took the proof", async () => {
    mocks.enqueue.mockRejectedValue(new Error("queue unavailable"));
    const { result } = readyToSend();
    const id = result.current.clientEvidenceId;

    await act(async () => {
      await expect(result.current.submit()).resolves.toBe(false);
    });

    expect(result.current.landing).toBeNull();
    expect(result.current.clientEvidenceId).toBe(id);
    expect(result.current.note).toBe("Posts replaced");
    expect(mocks.draft.clear).not.toHaveBeenCalled();
    expect(mocks.toasts.dismiss).toHaveBeenCalled();
  });

  it("lands on the promise with the proof kept when the signature is declined", async () => {
    mocks.enqueue.mockImplementation(async ({ report }) => {
      report?.({ stage: "admitted", jobId: "job-1" });
      report?.({ stage: "wallet" });
      report?.({ stage: "declined" });
      return "job-1";
    });
    const { result } = readyToSend();
    const id = result.current.clientEvidenceId;

    await act(async () => {
      await expect(result.current.submit()).resolves.toBe(true);
    });

    // Nothing was sent; the queued job carries the same identity, and the
    // promise offers Send Now and Discard.
    expect(result.current.landing).toBe("declined");
    expect(mocks.enqueue.mock.calls[0]?.[0]).toMatchObject({
      payload: { clientEvidenceId: id },
    });
    expect(mocks.toasts.notAdded).toHaveBeenCalledOnce();
    expect(mocks.toasts.takingLonger).not.toHaveBeenCalled();
    expect(mocks.draft.clear).toHaveBeenCalledOnce();
    // Nothing left the phone, so the promise shows its notice, not a proof on its way.
    const onItsWay = renderHook(() => useProofSend(proofSendKey(DEMO_CHAIN_ID, 1001n, TUNDE)));
    expect(onItsWay.result.current).toBeNull();
  });

  it("still lands on the promise when a send fails after the queue took the proof", async () => {
    mocks.enqueue.mockImplementation(async ({ report }) => {
      report?.({ stage: "admitted", jobId: "job-1" });
      throw new Error("execution reverted");
    });
    const { result } = readyToSend();

    await act(async () => {
      await expect(result.current.submit()).resolves.toBe(true);
    });

    expect(result.current.landing).toBe("failed");
    expect(mocks.toasts.couldNotAdd).toHaveBeenCalledWith(onOpenYourWork);
  });

  it("says a proof added offline is saved, and hands over at once", async () => {
    mocks.isOnline = false;
    mocks.enqueue.mockImplementation(async ({ report }) => {
      report?.({ stage: "admitted", jobId: "job-1" });
      report?.({ stage: "queued" });
      return "job-1";
    });
    const { result } = readyToSend();

    await act(async () => {
      await result.current.submit();
    });

    expect(result.current.landing).toBe("queued");
    expect(mocks.toasts.adding).not.toHaveBeenCalled();
    expect(mocks.toasts.savedOffline).toHaveBeenCalledOnce();
  });

  it("follows a background send to its end after the screen has handed over", async () => {
    mocks.sendsFromTap = false;
    mocks.enqueue.mockImplementation(async ({ report }) => {
      report?.({ stage: "admitted", jobId: "job-1" });
      report?.({ stage: "queued" });
      return "job-1";
    });
    const { result, unmount } = readyToSend();
    await act(async () => {
      await result.current.submit();
    });
    expect(result.current.landing).toBe("queued");
    unmount();

    const job = { id: "job-1", kind: "evidence", payload: {} } as unknown as Job;
    act(() => jobQueueEventBus.emit("job:completed", { jobId: "other", job, txHash: "0x1" }));
    expect(mocks.toasts.added).not.toHaveBeenCalled();
    act(() => jobQueueEventBus.emit("job:completed", { jobId: "job-1", job, txHash: "0x1" }));
    expect(mocks.toasts.added).toHaveBeenCalledWith({ sent: false, leads: true });
  });

  it("hears a background send that lands before the tap's own call returns", async () => {
    mocks.sendsFromTap = false;
    const job = { id: "job-1", kind: "evidence", payload: {} } as unknown as Job;
    mocks.enqueue.mockImplementation(async ({ report }) => {
      report?.({ stage: "admitted", jobId: "job-1" });
      // The flush picked it up and it landed while the call was still settling.
      jobQueueEventBus.emit("job:completed", { jobId: "job-1", job, txHash: "0x1" });
      report?.({ stage: "queued" });
      return "job-1";
    });
    const { result } = readyToSend();
    await act(async () => {
      await result.current.submit();
    });

    expect(mocks.toasts.added).toHaveBeenCalledWith({ sent: false, leads: true });
    expect(mocks.toasts.takingLonger).not.toHaveBeenCalled();
  });

  describe("Add and Send (D19)", () => {
    it("is offered to the lead, on alone and off with a team, and never to a teammate", () => {
      const { result, rerender } = renderController();
      expect(result.current.canSendToo).toBe(true);
      expect(result.current.sendToo).toBe(false);
      act(() => result.current.setSendToo(true));
      expect(result.current.sendToo).toBe(true);

      mocks.query.detail = commitmentDetailFixture({
        commitment: detail.commitment,
        contributors: [
          contributorFixture({ commitmentId: 1001n, contributor: TUNDE, isLead: true }),
        ],
      });
      const alone = renderController();
      expect(alone.result.current.sendToo).toBe(true);

      mocks.query.detail = detail;
      mocks.viewer = MARIA;
      rerender();
      expect(result.current.leads).toBe(false);
      expect(result.current.canSendToo).toBe(false);
      expect(result.current.sendToo).toBe(false);
    });

    it.each([
      [
        "garden work, which the chain never lets anyone send by hand",
        { commitmentType: "DOMAIN_IMPACT" },
      ],
      ["a waiting assessment", { requiresAssessment: true, assessmentUID: null }],
      ["a confirmer nobody can reach", { counterparty: null }],
    ] as const)("is not offered for %s", (_case, overrides) => {
      mocks.query.detail = commitmentDetailFixture({
        commitment: { ...detail.commitment, ...overrides },
        contributors: detail.contributors,
      });
      expect(renderController().result.current.canSendToo).toBe(false);
    });

    it("is not offered while the pool or cycle is still unread", () => {
      mocks.cycle = null;
      expect(renderController().result.current.canSendToo).toBe(false);
    });

    it("queues the send with the proof, and sends it only once the proof lands", async () => {
      const { result } = readyToSend();
      act(() => result.current.setSendToo(true));
      mocks.enqueue.mockImplementation(async ({ report }) => {
        report?.({ stage: "admitted", jobId: "job-1", followUpJobId: "job-2" });
        report?.({ stage: "wallet" });
        report?.({ stage: "confirming", txHash: "0x123" });
        // Sending for confirmation now would settle the team before the proof.
        expect(mocks.sendQueued).not.toHaveBeenCalled();
        report?.({ stage: "landed", txHash: "0x123" });
        return "job-1";
      });

      await act(async () => {
        await result.current.submit();
      });

      // One call queues both, so the send outlives this screen.
      expect(mocks.enqueue).toHaveBeenCalledOnce();
      expect(mocks.enqueue.mock.calls[0]?.[0]).toMatchObject({ act: "evidence", sendToo: true });
      await waitFor(() =>
        expect(mocks.sendQueued).toHaveBeenCalledWith({ jobId: "job-2", commitmentId: 1001n })
      );
      expect(mocks.toasts.adding).toHaveBeenCalledWith({ sendToo: true });
      await waitFor(() =>
        expect(mocks.toasts.added).toHaveBeenCalledWith({ sent: true, leads: true })
      );
    });

    it.each([
      [
        // The send stays queued behind the kept proof, for when the person sends it.
        "the proof did not land",
        [{ stage: "admitted", jobId: "job-1", followUpJobId: "job-2" }, { stage: "declined" }],
        "notAdded",
        [],
      ],
      [
        "the queue kept no send",
        [
          { stage: "admitted", jobId: "job-1" },
          { stage: "landed", txHash: "0x123" },
        ],
        "added",
        [{ sent: false, leads: true }],
      ],
    ] as const)("sends nothing for confirmation when %s", async (_case, events, toast, args) => {
      const { result } = readyToSend();
      act(() => result.current.setSendToo(true));
      mocks.enqueue.mockImplementation(async ({ report }) => {
        for (const event of events) report?.(event);
        return "job-1";
      });

      await act(async () => {
        await result.current.submit();
      });

      await waitFor(() => expect(mocks.toasts[toast]).toHaveBeenCalledWith(...args));
      expect(mocks.sendQueued).not.toHaveBeenCalled();
    });

    it("says sent only once the second act has landed, not while it waits in the queue", async () => {
      mocks.sendQueued.mockResolvedValue("queued");
      const { result } = readyToSend();
      act(() => result.current.setSendToo(true));
      mocks.enqueue.mockImplementation(async ({ report }) => {
        report?.({ stage: "admitted", jobId: "job-1", followUpJobId: "job-2" });
        report?.({ stage: "landed", txHash: "0x123" });
        return "job-1";
      });

      await act(async () => {
        await result.current.submit();
      });

      await waitFor(() =>
        expect(mocks.toasts.added).toHaveBeenCalledWith({ sent: false, leads: true })
      );
    });

    it("hears the background flush's second act from admission, and says sent once it lands", async () => {
      mocks.sendsFromTap = false;
      const { result } = readyToSend();
      act(() => result.current.setSendToo(true));
      mocks.enqueue.mockImplementation(async ({ report }) => {
        report?.({ stage: "admitted", jobId: "job-1", followUpJobId: "job-2" });
        report?.({ stage: "queued" });
        return "job-1";
      });
      await act(async () => {
        await result.current.submit();
      });

      // One flush lands the proof, then its send, before anything reads its outcome.
      const job = (id: string) => ({ id, kind: "evidence", payload: {} }) as unknown as Job;
      act(() => {
        jobQueueEventBus.emit("job:completed", {
          jobId: "job-1",
          job: job("job-1"),
          txHash: "0x1",
        });
        jobQueueEventBus.emit("job:processing", { jobId: "job-2", job: job("job-2") });
        jobQueueEventBus.emit("job:completed", {
          jobId: "job-2",
          job: job("job-2"),
          txHash: "0x2",
        });
      });

      await waitFor(() =>
        expect(mocks.toasts.added).toHaveBeenCalledWith({ sent: true, leads: true })
      );
      expect(mocks.sendQueued).not.toHaveBeenCalled();
    });
  });

  it("blocks the real controller after a failed read, then restores the full original draft", async () => {
    mocks.realDraft = true;
    const photo = new File(["photo"], "restored.jpg", { type: "image/jpeg" });
    const key = commitmentProofDraftKey({
      chainId: DEMO_CHAIN_ID,
      viewer: TUNDE,
      commitmentId: 1001n,
    });
    useCommitmentProofDraftStore.getState().saveDraft(key, {
      note: "Restored words",
      links: ["https://example.org"],
      credited: [MARIA],
      clientEvidenceId: "restored-id",
    });
    const repository: ProofDraftRepository = {
      load: vi.fn().mockRejectedValueOnce(new Error("storage denied")).mockResolvedValue([photo]),
      save: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
      previewUrls: () => [],
      revoke: () => undefined,
    };
    const { result } = renderController(repository);

    await waitFor(() => expect(result.current.status).toBe("draftRestoreFailed"));
    expect(result.current.readiness("details").canAdvance).toBe(false);
    await act(async () => expect(await result.current.submit()).toBe(false));
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(repository.save).not.toHaveBeenCalled();
    expect(useCommitmentProofDraftStore.getState().drafts[key].note).toBe("Restored words");
    act(() => result.current.retryDraftRestore());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await waitFor(() => expect(result.current.draftPersistence).toBe("saved"));
    expect(result.current).toMatchObject({
      media: [photo],
      note: "Restored words",
      links: ["https://example.org"],
      credited: [MARIA],
      clientEvidenceId: "restored-id",
    });
    await act(async () => expect(await result.current.submit()).toBe(true));
    expect(mocks.enqueue.mock.calls[0][0]).toMatchObject({
      payload: {
        clientEvidenceId: "restored-id",
        media: [photo],
        note: "Restored words",
      },
    });
    expect(repository.clear).toHaveBeenCalledWith(key);
  });

  it("blocks advance/send on an unsaved attachment and retries the current in-memory proof", async () => {
    mocks.realDraft = true;
    const original = new File(["original"], "original.jpg", { type: "image/jpeg" });
    const latest = new File(["latest"], "latest.jpg", { type: "image/jpeg" });
    const repository: ProofDraftRepository = {
      load: vi.fn(async () => [original]),
      save: vi
        .fn()
        .mockRejectedValueOnce(new DOMException("quota", "QuotaExceededError"))
        .mockResolvedValue(undefined),
      clear: vi.fn(async () => undefined),
      previewUrls: () => [],
      revoke: () => undefined,
    };
    const { result } = renderController(repository);
    await waitFor(() => expect(result.current.draftPersistence).toBe("saved"));
    const id = result.current.clientEvidenceId;
    await act(async () => {
      await result.current.pick([latest]);
    });
    await waitFor(() => expect(result.current.draftPersistence).toBe("failed"));
    expect(result.current.media).toEqual([original, latest]);
    expect(result.current.readiness("media").canAdvance).toBe(false);
    expect(result.current.readiness("review").canAdvance).toBe(false);
    await act(async () => expect(await result.current.submit()).toBe(false));
    expect(mocks.enqueue).not.toHaveBeenCalled();
    act(() => result.current.retryDraftSave());
    await waitFor(() => expect(result.current.draftPersistence).toBe("saved"));
    expect(result.current.clientEvidenceId).toBe(id);
    expect(result.current.media).toEqual([original, latest]);
    expect(repository.load).toHaveBeenCalledTimes(1);
    expect(repository.save).toHaveBeenLastCalledWith(expect.any(String), [original, latest]);
    expect(result.current.readiness("review").canAdvance).toBe(true);
  });

  it("restores a new mounted key without leaking the old words, identity or admitted state", async () => {
    mocks.realDraft = true;
    const firstKey = commitmentProofDraftKey({
      chainId: DEMO_CHAIN_ID,
      viewer: TUNDE,
      commitmentId: 1001n,
    });
    const nextKey = commitmentProofDraftKey({
      chainId: DEMO_CHAIN_ID,
      viewer: TUNDE,
      commitmentId: 1002n,
    });
    const words = {
      note: "First proof",
      links: [],
      credited: [TUNDE],
      clientEvidenceId: "first-id",
    };
    useCommitmentProofDraftStore.getState().saveDraft(firstKey, words);
    useCommitmentProofDraftStore.getState().saveDraft(nextKey, {
      ...words,
      note: "Next proof",
      credited: [MARIA],
      clientEvidenceId: "next-id",
    });
    const first = new File(["first"], "first.jpg", { type: "image/jpeg" });
    const next = new File(["next"], "next.jpg", { type: "image/jpeg" });
    let finish!: (files: File[]) => void;
    const waiting = new Promise<File[]>((resolve) => {
      finish = resolve;
    });
    const repository: ProofDraftRepository = {
      load: vi.fn(async (key) => (key === firstKey ? [first] : waiting)),
      save: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
      previewUrls: () => [],
      revoke: () => undefined,
    };
    const { result, rerender } = renderHookWithProviders(
      ({ id }) =>
        useProofComposerController({
          chainId: DEMO_CHAIN_ID,
          commitmentId: id,
          routeGarden: DEMO_GARDEN,
          draftRepository: repository,
        }),
      { initialProps: { id: 1001n } }
    );
    await waitFor(() => expect(result.current.draftPersistence).toBe("saved"));
    act(() => result.current.setSendToo(true));
    await act(async () => expect(await result.current.submit()).toBe(true));
    expect(result.current.landing).toBe("sending");
    mocks.query.detail = commitmentDetailFixture({
      commitment: { ...detail.commitment, commitmentId: 1002n },
      contributors: detail.contributors,
    });
    rerender({ id: 1002n });
    expect(result.current.status).toBe("restoringDraft");
    await act(async () => expect(await result.current.submit()).toBe(false));
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(repository.save).not.toHaveBeenCalledWith(nextKey, expect.anything());
    expect(useCommitmentProofDraftStore.getState().drafts[nextKey].note).toBe("Next proof");
    await act(async () => finish([next]));
    await waitFor(() => expect(result.current.draftPersistence).toBe("saved"));
    expect(result.current).toMatchObject({
      status: "ready",
      media: [next],
      note: "Next proof",
      links: [],
      credited: [MARIA],
      clientEvidenceId: "next-id",
      landing: null,
      sendToo: false,
    });
    await act(async () => expect(await result.current.submit()).toBe(true));
    expect(mocks.enqueue.mock.calls[1][0]).toMatchObject({
      payload: {
        commitmentId: 1002n,
        clientEvidenceId: "next-id",
        media: [next],
        note: "Next proof",
      },
    });
  });

  it("releases proof preview URLs on unmount", () => {
    const { unmount } = renderController();
    unmount();
    expect(mocks.cleanup).toHaveBeenCalledWith("proof");
  });

  it("reconciles late old-key admission without retiring or landing the new form", async () => {
    mocks.realDraft = true;
    const firstKey = commitmentProofDraftKey({
      chainId: DEMO_CHAIN_ID,
      viewer: TUNDE,
      commitmentId: 1001n,
    });
    const nextKey = commitmentProofDraftKey({
      chainId: DEMO_CHAIN_ID,
      viewer: TUNDE,
      commitmentId: 1002n,
    });
    const words = {
      note: "First proof",
      links: [],
      credited: [TUNDE],
      clientEvidenceId: "first-id",
    };
    useCommitmentProofDraftStore.getState().saveDraft(firstKey, words);
    useCommitmentProofDraftStore
      .getState()
      .saveDraft(nextKey, { ...words, note: "Next proof", clientEvidenceId: "next-id" });
    const first = new File(["first"], "first.jpg", { type: "image/jpeg" });
    const next = new File(["next"], "next.jpg", { type: "image/jpeg" });
    const repository: ProofDraftRepository = {
      load: vi.fn(async (key) => (key === firstKey ? [first] : [next])),
      save: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
      previewUrls: () => [],
      revoke: vi.fn(),
    };
    let admitFirst!: () => void;
    let admitNext!: () => void;
    let signNext!: () => void;
    const firstAdmission = new Promise<void>((resolve) => {
      admitFirst = resolve;
    });
    const nextAdmission = new Promise<void>((resolve) => {
      admitNext = resolve;
    });
    const nextSignature = new Promise<void>((resolve) => {
      signNext = resolve;
    });
    mocks.enqueue
      .mockImplementationOnce(async ({ report }) => {
        await firstAdmission;
        report?.({ stage: "admitted", jobId: "first-job" });
        report?.({ stage: "confirming", txHash: "0x1" });
        report?.({ stage: "landed", txHash: "0x1" });
        return "first-job";
      })
      .mockImplementationOnce(async ({ report }) => {
        await nextAdmission;
        report?.({ stage: "admitted", jobId: "next-job" });
        await nextSignature;
        report?.({ stage: "confirming", txHash: "0x2" });
        return "next-job";
      });
    const { result, rerender } = renderHookWithProviders(
      ({ id }) =>
        useProofComposerController({
          chainId: DEMO_CHAIN_ID,
          commitmentId: id,
          routeGarden: DEMO_GARDEN,
          draftRepository: repository,
        }),
      { initialProps: { id: 1001n } }
    );
    await waitFor(() => expect(result.current.draftPersistence).toBe("saved"));
    let sendingFirst!: Promise<boolean>;
    act(() => {
      sendingFirst = result.current.submit();
    });
    await waitFor(() => expect(mocks.enqueue).toHaveBeenCalledOnce());
    mocks.query.detail = commitmentDetailFixture({
      commitment: { ...detail.commitment, commitmentId: 1002n },
      contributors: detail.contributors,
    });
    rerender({ id: 1002n });
    await waitFor(() => expect(result.current.draftPersistence).toBe("saved"));
    let sendingNext!: Promise<boolean>;
    act(() => {
      sendingNext = result.current.submit();
    });
    await waitFor(() => expect(mocks.enqueue).toHaveBeenCalledTimes(2));
    await act(async () => {
      admitFirst();
      expect(await sendingFirst).toBe(true);
    });
    expect(result.current).toMatchObject({
      status: "ready",
      landing: null,
      clientEvidenceId: "next-id",
      note: "Next proof",
      media: [next],
    });
    expect(repository.clear).toHaveBeenCalledWith(firstKey);
    expect(repository.clear).not.toHaveBeenCalledWith(nextKey);
    expect(repository.revoke).not.toHaveBeenCalled();
    expect(useCommitmentProofDraftStore.getState().drafts[nextKey].clientEvidenceId).toBe(
      "next-id"
    );
    await act(async () => expect(await result.current.submit()).toBe(false));
    expect(mocks.enqueue).toHaveBeenCalledTimes(2);
    await act(async () => {
      admitNext();
    });
    await waitFor(() => expect(repository.clear).toHaveBeenCalledWith(nextKey));
    expect(result.current.status).toBe("ready");
    expect(result.current.draftPersistence).toBe("saved");
    expect(result.current.media).toEqual([next]);
    expect(result.current.landing).toBeNull();
    await act(async () => {
      signNext();
      expect(await sendingNext).toBe(true);
    });
    expect(result.current.landing).toBe("sending");
    expect(repository.clear).toHaveBeenCalledWith(nextKey);
  });
});

describe("usePendingProofConsent", () => {
  it("keeps a blocked proof intact and attaches current consent on retry", async () => {
    const job: Job = {
      id: "proof-1",
      kind: "evidence",
      userAddress: TUNDE,
      createdAt: 1,
      attempts: 5,
      synced: false,
      lastError: "unavailable:upload-policy-required",
      payload: { cid: "bafy-staged", note: "Beds cleared" },
      meta: { evidenceAttempts: 1 },
    };
    mocks.amendJob.mockImplementationOnce(async (_id, amend) => amend(job));
    const { result } = renderHookWithProviders(() => usePendingProofConsent(job.id));
    await expect(result.current.authorize()).resolves.toBe(true);
    expect(job).toMatchObject({
      payload: { cid: "bafy-staged", note: "Beds cleared", uploadConsent: uploadConsent(TUNDE) },
      meta: { evidenceAttempts: 1 },
    });
  });
});
