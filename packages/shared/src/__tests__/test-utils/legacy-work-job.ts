import { createHash } from "node:crypto";
import type { Address } from "../../types/domain";
import type { WorkJobPayload } from "../../types/job-queue";
import { uploadConsent } from "./upload-policy";

/**
 * A work job stored before jobs kept their Action's domain and slug, its metadata already uploaded.
 * The bytes are written out, not built, so a change to what such a job publishes fails: the encoder
 * reuses the saved upload only while the hash of what it would publish still matches.
 */
export function legacyUploadedWork(owner: Address, gardenAddress: Address) {
  const metadata =
    `{"details":{"beds":3},"uploadConsent":${JSON.stringify(uploadConsent(owner))},` +
    `"timeSpentMinutes":30,"tags":["soil"],"clientWorkId":"client-1","title":"Weeding",` +
    `"feedback":"Weeded the east beds","actionUID":7,"submittedAt":"2026-09-17T09:00:00.000Z",` +
    `"attachments":[]}`;
  const payload: WorkJobPayload = {
    uploadConsent: uploadConsent(owner),
    actionUID: 7,
    gardenAddress,
    title: "Weeding",
    feedback: "Weeded the east beds",
    details: { beds: 3 },
    timeSpentMinutes: 30,
    tags: ["soil"],
    clientWorkId: "client-1",
    uploadCheckpoint: {
      submittedAt: "2026-09-17T09:00:00.000Z",
      files: {},
      metadata: {
        contentHash: createHash("sha256").update(metadata).digest("hex"),
        cid: "bafy-uploaded-before",
      },
    },
  };
  return { payload, metadata };
}
