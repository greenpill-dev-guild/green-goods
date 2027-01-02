/**
 * @vitest-environment happy-dom
 *
 * What a Your Work row reads while its photos upload, composed: the real queue, IndexedDB,
 * claims, background preparation, encoder and checkpoints under the two hooks the list reads
 * (`useMyWorks`, `useWorkUploads`). Only the network edges are faked. Each has its own tests;
 * the stale "Preparing to upload" lived between them (PRD-1812).
 */
// TEST-QUALITY: allow-small-test-file - one composed upload journey, whole and interrupted; each part has its own suite
import "fake-indexeddb/auto";
import { webcrypto } from "node:crypto";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const USER = "0x1111111111111111111111111111111111111111";
const GARDEN = "0x2222222222222222222222222222222222222222";
const CHAIN = 11155111;
const mocks = vi.hoisted(() => ({ file: vi.fn(), json: vi.fn(), send: vi.fn() }));

vi.mock("../../../modules/data/ipfs/upload", () => ({
  uploadFileToIPFS: mocks.file,
  uploadJSONToIPFS: mocks.json,
}));
vi.mock("../../../modules/work/simulate", () => ({
  simulateWorkSubmission: async () => undefined,
}));
vi.mock("../../../modules/data/eas", () => ({
  getGardenerWorkPage: async () => ({ works: [], nextCursor: null }),
  getWorksByUIDs: async () => [],
}));
vi.mock("../../../modules/app/posthog", () => ({ track: vi.fn() }));
vi.mock("../../../config/default-chain", () => ({ DEFAULT_CHAIN_ID: 11155111 }));
vi.mock("../../../hooks/auth/useUser", () => ({ useUser: () => ({ user: { id: USER } }) }));
vi.mock("../../../hooks/auth/usePrimaryAddress", () => ({ usePrimaryAddress: () => USER }));
vi.mock("../../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => ({ authMode: "passkey", sendContractCall: mocks.send }),
}));

import { useMyWorks } from "../../../hooks/work/useMyWorks";
import { useWorkUploads } from "../../../hooks/work/useWorkUploads";
import { jobQueue } from "../../../modules/job-queue/default-instance";
import { jobQueueDB } from "../../../modules/job-queue/db";
import { acquireAvailableWorkJobs, holdWorkClaims } from "../../../modules/job-queue/work-claims";
import { prepareQueuedJob } from "../../../modules/work/prepare-queued-work";
import {
  createUploadPreparation,
  setActiveUploadPreparation,
  type UploadPreparation,
} from "../../../modules/work/upload-preparation";
import { cleanPhoto, photoFile } from "../../test-utils/photo-fixtures";
import { renderHookWithProviders } from "../../test-utils/render-helpers";
import { uploadConsent } from "../../test-utils/upload-policy";

const photo = (label: string, name = label) =>
  photoFile(cleanPhoto("image/jpeg", { label }), `${name}.jpg`, "image/jpeg");

/** Uploads under way, each held until the test lets it land or cuts it. */
let onTheWire: Array<{ name: string; land(): void; cut(): void }> = [];
let preparation: UploadPreparation;
let jobId: string;

/** Your Work's list as it reads this one work, recording every count it showed. */
function openYourWork() {
  const counts: string[] = [];
  const view = renderHookWithProviders(() => {
    const works = useMyWorks({ includeOffline: true });
    const uploads = useWorkUploads();
    const work = works.data.find((row) => row.id === jobId);
    const progress = uploads.uploadProgressOf(jobId);
    const count = progress && `${progress.uploaded} of ${progress.total}`;
    if (count && counts.at(-1) !== count) counts.push(count);
    return {
      state: work && (JSON.parse(work.metadata).submissionState as string),
      status: work?.status,
      preparation: uploads.preparationOf(jobId),
      count,
    };
  });
  return { ...view, counts };
}

beforeEach(async () => {
  vi.clearAllMocks();
  // Photos are binary, so they are hashed with real WebCrypto, not the setup's text-only stand-in.
  vi.stubGlobal("crypto", webcrypto);
  onTheWire = [];
  mocks.json.mockResolvedValue({ cid: "metadata-cid" });
  mocks.file.mockImplementation(
    (file: File) =>
      new Promise((resolve, reject) => {
        onTheWire.push({
          name: file.name,
          land: () => resolve({ cid: `cid-${file.name}` }),
          cut: () => reject(new TypeError("Failed to fetch")),
        });
      })
  );
  // Three picks, two of them the same photo.
  jobId = await jobQueue.addJob(
    "work",
    {
      title: "Weeding",
      uploadConsent: uploadConsent(USER),
      actionUID: 1,
      gardenAddress: GARDEN,
      feedback: "",
      details: {},
      timeSpentMinutes: 10,
      clientWorkId: webcrypto.randomUUID(),
      media: [photo("beds"), photo("beds", "beds-again"), photo("path")],
    },
    USER,
    { chainId: CHAIN }
  );
  preparation = createUploadPreparation({
    userAddress: USER,
    chainId: CHAIN,
    confirmOnline: async () => true,
    isVisible: () => true,
    isDataSaverOn: () => false,
    listJobs: () => jobQueueDB.getJobs({ userAddress: USER, synced: false }),
    getJob: (id) => jobQueueDB.getJob(id),
    acquire: (ids) => acquireAvailableWorkJobs(ids, { background: true }),
    hold: holdWorkClaims,
    prepare: (job, chainId, claim) => prepareQueuedJob(job, chainId, claim),
    recover: async () => undefined,
    now: () => Date.now(),
    record: () => undefined,
  });
});

afterEach(async () => {
  cleanup();
  preparation.stop();
  setActiveUploadPreparation(undefined);
  const db = await jobQueueDB.init();
  await Promise.all([db.jobs.clear(), db.job_images.clear(), db.execution_claims.clear()]);
  vi.unstubAllGlobals();
});

describe("a queued work's status in Your Work while its photos upload", () => {
  it("counts each picked photo as it lands, then reads ready without a reload", async () => {
    const list = openYourWork();
    await waitFor(() => expect(list.result.current.state).toBe("preparing"));
    // Nothing has read the photos yet: it is preparing, with no count to show.
    expect(list.result.current.count).toBeUndefined();

    act(() => preparation.schedule());
    await waitFor(() => expect(list.result.current.count).toBe("0 of 3"));
    await waitFor(() => expect(onTheWire).toHaveLength(1));

    // The two identical photos go up once and both count.
    act(() => onTheWire[0].land());
    await waitFor(() => expect(list.result.current.count).toBe("2 of 3"));
    await waitFor(() =>
      expect(onTheWire.map(({ name }) => name)).toEqual(["beds.jpg", "path.jpg"])
    );
    expect(list.result.current.state).toBe("preparing");

    act(() => onTheWire[1].land());
    await waitFor(() => expect(list.result.current.state).toBe("ready"));
    expect(list.counts).toEqual(["0 of 3", "2 of 3", "3 of 3"]);
    // Ready is not sent: it still waits on this phone for an Upload tap.
    expect(list.result.current.status).toBe("offline");
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("keeps what uploaded through a cut and a reload, then uploads only the missing photo", async () => {
    const before = openYourWork();
    act(() => preparation.schedule());
    await waitFor(() => expect(onTheWire).toHaveLength(1));
    act(() => onTheWire[0].land());
    await waitFor(() => expect(before.result.current.count).toBe("2 of 3"));
    await waitFor(() => expect(onTheWire).toHaveLength(2));
    act(() => onTheWire[1].cut());
    await waitFor(() => expect(before.result.current.preparation).toBe("retrying"));
    expect(before.result.current).toMatchObject({ state: "preparing", count: "2 of 3" });
    before.unmount();

    // A reload starts from storage alone: the work, its photos and what already uploaded.
    const after = openYourWork();
    await waitFor(() =>
      expect(after.result.current).toMatchObject({ state: "preparing", count: "2 of 3" })
    );
    expect(await jobQueueDB.getImagesForJob(jobId)).toHaveLength(3);

    act(() => preparation.retryNow(jobId));
    await waitFor(() => expect(onTheWire).toHaveLength(3));
    expect(onTheWire[2].name).toBe("path.jpg");
    await waitFor(() => expect(after.result.current.preparation).toBe("working"));
    act(() => onTheWire[2].land());

    await waitFor(() => expect(after.result.current.state).toBe("ready"));
    expect(after.counts).toEqual(["2 of 3", "3 of 3"]);
    expect(mocks.file).toHaveBeenCalledTimes(3);
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
