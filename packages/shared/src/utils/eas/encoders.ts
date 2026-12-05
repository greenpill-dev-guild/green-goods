import { getUploadConcurrency, pooledSettled } from "./upload-pool";
import {
  InvalidWorkAttachmentError,
  PendingHeicConversionError,
  validateWorkAttachments,
  hashWorkBytes,
  identifyWorkFile,
  isWorkDocument,
  publishableWorkFile,
  publishedWorkFiles,
  roundWorkLocation,
} from "../../modules/work/work-attachments";
import { SchemaEncoder } from "@ethereum-attestation-service/eas-sdk";
import { decodeAbiParameters, type Hex, parseAbiParameters } from "viem";
import { getEASConfig } from "../../config/blockchain";
import { trackUploadBatchProgress, trackUploadError } from "../../modules/app/error-tracking";
import { uploadFileToIPFS, uploadJSONToIPFS } from "../../modules/data/ipfs/upload";
import type {
  Address,
  Domain,
  WorkApprovalDraft,
  WorkDraft,
  WorkUploadCheckpoint,
} from "../../types/domain";
import { buildWorkMetadataPayload } from "./work-metadata";
import { assertWorkUploadConsent } from "../../modules/work/upload-policy";

/**
 * Maps MIME types to file extensions.
 * Returns the appropriate extension for a given MIME type.
 */
function getExtensionFromMimeType(mimeType: string): string {
  const mimeMap: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/heic": "heic",
    "image/heif": "heif",
    "image/svg+xml": "svg",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "application/pdf": "pdf",
    "application/octet-stream": "bin",
  };

  // Extract subtype (e.g., "jpeg" from "image/jpeg" or "image/jpeg;charset=UTF-8")
  const subtype = mimeType.split("/")[1]?.split(";")[0];

  // Return mapped extension, or the subtype itself, or fallback to 'bin'
  return mimeMap[mimeType] || subtype || "bin";
}

/**
 * Simulates work data encoding with dummy IPFS hashes.
 * Used to validate contract interactions before performing expensive uploads.
 */
export function simulateWorkData(data: WorkDraft, chainId: number | string) {
  const easConfig = getEASConfig(chainId);
  const schema = easConfig.WORK.schema as `0x${string}`;
  const schemaEncoder = new SchemaEncoder(schema);

  // Use dummy CID for simulation to avoid IPFS uploads
  const DUMMY_CID = "QmSimulationDummyHashForValidation000000000000";

  // One dummy CID per photo or video; documents publish in the metadata instead.
  const media = data.media.filter((file) => !isWorkDocument(file)).map(() => DUMMY_CID);

  // Use dummy CID for metadata JSON
  const metadataCID = DUMMY_CID;

  const encodedData = schemaEncoder.encodeData([
    { name: "actionUID", value: data.actionUID, type: "uint256" },
    { name: "title", value: data.title, type: "string" },
    { name: "feedback", value: data.feedback, type: "string" },
    { name: "metadata", value: metadataCID, type: "string" },
    { name: "media", value: media, type: "string[]" },
  ]) as `0x${string}`;

  return encodedData;
}

/**
 * Options for work data encoding
 */
export interface EncodeWorkDataOptions {
  uploaderAddress?: Address;
  /** The published content, available for a receipt-confirmed local preview. */
  onEncoded?: (content: { metadata: Record<string, unknown>; media: string[] }) => void;
  checkpoint?: WorkUploadCheckpoint;
  onCheckpoint?: (checkpoint: WorkUploadCheckpoint) => Promise<void>;
  /** Stable submission identity. New submissions always supply it. */
  clientWorkId?: string;
  /** Garden address for tracking context */
  gardenAddress?: string;
  /** Auth mode for tracking context */
  authMode?: import("../../types/auth").AuthMode;
  /** Per-file upload progress callback */
  onFileProgress?: (progress: { completed: number; total: number; fileIndex: number }) => void;
  /** Batch ID for correlating upload events with submission errors */
  uploadBatchId?: string;
  /** The Submit attempt the uploads belong to, sent with each signing request (PRD-1601). */
  attemptId?: string;
  /** Domain for v2 metadata; null (unknown domain) falls back to legacy v1 metadata rather than fabricating a domain */
  domain?: Domain | null;
  /** Action slug for v2 metadata */
  actionSlug?: string;
}

/**
 * Uploads supporting files and encodes a work attestation payload for EAS.
 * Includes comprehensive tracking for debugging upload failures.
 */
export async function encodeWorkData(
  data: WorkDraft,
  chainId: number | string,
  options: EncodeWorkDataOptions = {}
) {
  assertWorkUploadConsent(data.uploadConsent, options.uploaderAddress);
  const checkpoint = options.checkpoint ?? { submittedAt: new Date().toISOString(), files: {} };
  let checkpointWrite: Promise<void> = Promise.resolve();
  const persistCheckpoint = () => {
    checkpointWrite = checkpointWrite
      .catch(() => undefined)
      .then(() => options.onCheckpoint?.(structuredClone(checkpoint)));
    return checkpointWrite;
  };
  await persistCheckpoint();
  const uploadCachedFile = async (file: File, context: Parameters<typeof uploadFileToIPFS>[1]) => {
    const attachment = await identifyWorkFile(file);
    const cached = checkpoint.files[attachment.contentHash];
    if (cached) {
      await persistCheckpoint();
      return { cid: cached.cid };
    }
    const result = await uploadFileToIPFS(file, context);
    checkpoint.files[attachment.contentHash] = {
      attachmentId: attachment.id,
      contentHash: attachment.contentHash,
      cid: result.cid,
    };
    await persistCheckpoint();
    return result;
  };
  const startTime = Date.now();
  const easConfig = getEASConfig(chainId);
  const schema = easConfig.WORK.schema as `0x${string}`;
  const schemaEncoder = new SchemaEncoder(schema);

  // Calculate total size for tracking
  const totalFiles = data.media.length;
  const totalSizeBytes = data.media.reduce((sum, file) => sum + (file?.size || 0), 0);

  const batchId = options.uploadBatchId;

  // Track batch upload started
  trackUploadBatchProgress({
    stage: "started",
    uploadBatchId: batchId,
    totalFiles: totalFiles + 1, // +1 for metadata JSON
    completedFiles: 0,
    failedFiles: 0,
    totalSizeBytes,
    elapsedMs: 0,
    source: "encodeWorkData",
    gardenAddress: options.gardenAddress,
  });

  let completedFiles = 0;
  let failedFiles = 0;

  const attachmentErrors = validateWorkAttachments(data.media, data.audioNotes);
  if (attachmentErrors.length) {
    if (!validateWorkAttachments(data.media, data.audioNotes, 0, { pendingHeic: "accept" }).length)
      throw new PendingHeicConversionError();
    throw new InvalidWorkAttachmentError(attachmentErrors.join(", "));
  }

  // Upload media files in PARALLEL for better performance
  // Normalize files first (synchronous operation) with proper type validation
  let normalizedFiles: File[];
  try {
    // Cast to unknown[] for defensive runtime validation (type may differ at runtime)
    normalizedFiles = (data.media as unknown[]).map((maybeFile, index) => {
      if (maybeFile instanceof File) {
        return maybeFile;
      }
      if (maybeFile instanceof Blob) {
        // Derive file extension from MIME type instead of hardcoding .jpg
        const ext = getExtensionFromMimeType(maybeFile.type || "application/octet-stream");
        return new File([maybeFile], `work-media-${Date.now()}-${index}.${ext}`, {
          type: maybeFile.type || "application/octet-stream",
          lastModified: Date.now(),
        });
      }
      throw new Error(`Invalid media item at index ${index}: expected File or Blob`);
    });
  } catch (error) {
    // Track normalization failures for debugging
    trackUploadError(error, {
      uploadCategory: "encoding",
      source: "encodeWorkData",
      gardenAddress: options.gardenAddress,
      authMode: options.authMode,
      userAction: "normalizing media files for submission",
      severity: "error",
      recoverable: false,
      metadata: {
        step: "normalize",
        mediaCount: data.media.length,
        contentTypes: data.media.slice(0, 5).map((f) => {
          // Runtime type check: f could be non-File at runtime despite typed as File[]
          const maybeFile = f as unknown;
          if (maybeFile && typeof maybeFile === "object" && "type" in maybeFile) {
            return (maybeFile as { type?: string }).type || "unknown";
          }
          return "unknown";
        }),
      },
    });
    throw error;
  }

  // Every photo loses its location and camera metadata before anything is
  // pinned, including work queued before intake removed it. One at a time, so
  // only one photo's bytes are read into memory at once.
  const publishedFiles: File[] = [];
  for (const file of normalizedFiles) publishedFiles.push(await publishableWorkFile(file));

  // Upload files with adaptive concurrency based on connection quality.
  // On slow connections (2g/3g), limits parallel uploads to avoid overwhelming bandwidth.
  const concurrency = getUploadConcurrency(publishedFiles.length);
  const uploadTasks = publishedFiles.map(
    (file, index) => () =>
      uploadCachedFile(file, {
        fileIndex: index,
        totalFiles: totalFiles,
        source: "encodeWorkData",
        gardenAddress: options.gardenAddress,
        authMode: options.authMode,
        attemptId: options.attemptId,
      }).then((result) => {
        completedFiles++;
        options.onFileProgress?.({
          completed: completedFiles,
          total: totalFiles,
          fileIndex: index,
        });
        // Track individual file completion
        trackUploadBatchProgress({
          stage: "file_complete",
          uploadBatchId: batchId,
          totalFiles: totalFiles + 1,
          completedFiles,
          failedFiles,
          totalSizeBytes,
          elapsedMs: Date.now() - startTime,
          source: "encodeWorkData",
          gardenAddress: options.gardenAddress,
        });
        return { index, cid: result.cid };
      })
  );

  const uploadResults = await pooledSettled(uploadTasks, concurrency);

  // Process results and handle any failures
  const cids: string[] = [];
  const errors: Array<{ index: number; error: unknown }> = [];

  for (let i = 0; i < uploadResults.length; i++) {
    const result = uploadResults[i];
    if (result.status === "fulfilled") {
      cids[result.value.index] = result.value.cid;
    } else {
      failedFiles++;
      const maybeFile = data.media[i];
      errors.push({ index: i, error: result.reason });

      // Track encoding-level error with full context
      trackUploadError(result.reason, {
        uploadCategory: "encoding",
        uploadBatchId: batchId,
        fileIndex: i,
        totalFiles: totalFiles,
        fileSize: maybeFile?.size,
        fileType: maybeFile?.type,
        fileName: maybeFile?.name,
        uploadDurationMs: Date.now() - startTime,
        source: "encodeWorkData",
        gardenAddress: options.gardenAddress,
        authMode: options.authMode,
        userAction: "encoding work data for submission",
        severity: "error",
        recoverable: true,
        metadata: {
          action_uid: data.actionUID,
          action_title: data.title,
          completed_files: completedFiles,
          total_files: totalFiles,
        },
      });
    }
  }

  // If any uploads failed, throw with details
  if (errors.length > 0) {
    trackUploadBatchProgress({
      stage: "failed",
      uploadBatchId: batchId,
      totalFiles: totalFiles + 1,
      completedFiles,
      failedFiles,
      totalSizeBytes,
      elapsedMs: Date.now() - startTime,
      source: "encodeWorkData",
      gardenAddress: options.gardenAddress,
      error: `${errors.length} file(s) failed to upload`,
    });
    const firstError = errors[0].error;
    throw firstError instanceof Error ? firstError : new Error(String(firstError));
  }

  const { media, attachments, documents } = publishedWorkFiles(
    normalizedFiles.map((file, i) => ({ file, cid: cids[i], type: data.media[i].type }))
  );
  // Upload audio notes to IPFS (if any)
  let audioNoteCids: string[] = [];
  if (data.audioNotes && data.audioNotes.length > 0) {
    const audioUploadPromises = data.audioNotes.map(
      (file, index) => () =>
        uploadCachedFile(file, {
          fileIndex: index,
          totalFiles: data.audioNotes!.length,
          source: "encodeWorkData:audio",
          gardenAddress: options.gardenAddress,
          authMode: options.authMode,
          attemptId: options.attemptId,
        }).then((result) => result.cid)
    );

    const audioResults = await pooledSettled(
      audioUploadPromises,
      Math.min(2, getUploadConcurrency(data.audioNotes.length))
    );
    audioNoteCids = audioResults
      .filter((r): r is PromiseFulfilledResult<string> => r.status === "fulfilled")
      .map((r) => r.value);

    // Audio notes are explicit evidence; fail fast if any upload fails so users
    // can retry instead of silently submitting incomplete evidence.
    const audioFailures = audioResults.filter((r) => r.status === "rejected");
    if (audioFailures.length > 0) {
      trackUploadError(new Error(`${audioFailures.length} audio file(s) failed to upload`), {
        uploadCategory: "encoding",
        source: "encodeWorkData:audio",
        gardenAddress: options.gardenAddress,
        authMode: options.authMode,
        userAction: "uploading audio notes",
        severity: "warning",
        recoverable: true,
      });
      throw audioFailures[0].reason;
    }
  }

  // Upload metadata JSON (v2 if domain/slug provided, legacy otherwise)
  try {
    const { payload: metadataPayload, version: metadataType } = buildWorkMetadataPayload({
      uploadConsent: data.uploadConsent,
      title: data.title,
      feedback: data.feedback,
      actionUID: data.actionUID,
      timeSpentMinutes: data.timeSpentMinutes,
      details: data.details,
      location: roundWorkLocation(data.location),
      tags: data.tags,
      audioNoteCids,
      submittedAt: checkpoint.submittedAt,
      attachments,
      documents,
      clientWorkId: options.clientWorkId,
      draftClientWorkId: (data as unknown as Record<string, unknown>).clientWorkId as
        | string
        | undefined,
      domain: options.domain,
      actionSlug: options.actionSlug,
    });
    const metadataHash = await hashWorkBytes(
      new TextEncoder().encode(JSON.stringify(metadataPayload)).buffer
    );
    const metadata =
      checkpoint.metadata?.contentHash === metadataHash
        ? { cid: checkpoint.metadata.cid }
        : await uploadJSONToIPFS(metadataPayload as Record<string, unknown>, {
            source: "encodeWorkData",
            gardenAddress: options.gardenAddress,
            authMode: options.authMode,
            attemptId: options.attemptId,
            metadataType,
          });
    checkpoint.metadata = { contentHash: metadataHash, cid: metadata.cid };
    await persistCheckpoint();

    completedFiles++;

    // Track batch completion
    trackUploadBatchProgress({
      stage: "completed",
      uploadBatchId: batchId,
      totalFiles: totalFiles + 1,
      completedFiles,
      failedFiles,
      totalSizeBytes,
      elapsedMs: Date.now() - startTime,
      source: "encodeWorkData",
      gardenAddress: options.gardenAddress,
    });

    const encodedData = schemaEncoder.encodeData([
      { name: "actionUID", value: data.actionUID, type: "uint256" },
      { name: "title", value: data.title, type: "string" },
      { name: "feedback", value: data.feedback, type: "string" },
      { name: "metadata", value: metadata.cid, type: "string" },
      { name: "media", value: media, type: "string[]" },
    ]) as `0x${string}`;

    checkpoint.published = { data: encodedData, metadata: metadataPayload, media };
    await persistCheckpoint();
    options.onEncoded?.({ metadata: metadataPayload, media });
    return encodedData;
  } catch (error) {
    failedFiles++;

    // Track encoding-level error for metadata
    trackUploadError(error, {
      uploadCategory: "encoding",
      uploadBatchId: batchId,
      uploadDurationMs: Date.now() - startTime,
      source: "encodeWorkData",
      gardenAddress: options.gardenAddress,
      authMode: options.authMode,
      userAction: "encoding work metadata for submission",
      severity: "error",
      recoverable: true,
      metadata: {
        action_uid: data.actionUID,
        action_title: data.title,
        completed_files: completedFiles,
        total_files: totalFiles,
        failed_at: "metadata_upload",
      },
    });

    // Track batch failure
    trackUploadBatchProgress({
      stage: "failed",
      uploadBatchId: batchId,
      totalFiles: totalFiles + 1,
      completedFiles,
      failedFiles,
      totalSizeBytes,
      elapsedMs: Date.now() - startTime,
      source: "encodeWorkData",
      gardenAddress: options.gardenAddress,
      error: error instanceof Error ? error.message : String(error),
    });

    throw error;
  }
}

/** Produces an EAS payload for work approval attestations without side effects. */
export function encodeWorkApprovalData(data: WorkApprovalDraft, chainId: number | string) {
  const easConfig = getEASConfig(chainId);
  const schema = easConfig.WORK_APPROVAL.schema as `0x${string}`;
  const schemaEncoder = new SchemaEncoder(schema);

  const encodedData = schemaEncoder.encodeData([
    { name: "actionUID", value: data.actionUID, type: "uint256" },
    { name: "workUID", value: data.workUID, type: "bytes32" },
    { name: "approved", value: data.approved, type: "bool" },
    { name: "feedback", value: data.feedback ?? "", type: "string" },
    { name: "confidence", value: data.confidence, type: "uint8" },
    { name: "verificationMethod", value: data.verificationMethod, type: "uint8" },
    { name: "reviewNotesCID", value: data.reviewNotesCID ?? "", type: "string" },
  ]) as `0x${string}`;

  return encodedData;
}

/** The decision a work approval's data carries, read by the schema's own field names. */
export function decodeWorkApprovalData(
  data: Hex,
  chainId: number | string
): Pick<WorkApprovalDraft, "approved" | "feedback"> {
  const fields = parseAbiParameters(getEASConfig(chainId).WORK_APPROVAL.schema);
  const values = decodeAbiParameters(fields, data);
  const valueOf = (name: string) => values[fields.findIndex((field) => field.name === name)];
  return {
    approved: valueOf("approved") as boolean,
    feedback: (valueOf("feedback") as string) || undefined,
  };
}
