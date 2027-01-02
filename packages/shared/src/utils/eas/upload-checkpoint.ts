import { type FileUploadContext, uploadFileToIPFS } from "../../modules/data/ipfs/upload";
import { identifyWorkFile } from "../../modules/work/work-attachments";
import type { WorkUploadCheckpoint } from "../../types/domain";

/**
 * A work's file uploads, each recorded in its checkpoint as it lands, so a
 * retry sends only what is missing. Files are known by their content: one
 * already recorded, or going up now, is not sent again. While the checkpoint
 * cannot be saved, nothing further uploads.
 */
export function createCheckpointedUploads(
  checkpoint: WorkUploadCheckpoint,
  onCheckpoint?: (checkpoint: WorkUploadCheckpoint) => Promise<void>
) {
  let write: Promise<void> = Promise.resolve();
  let saveFailed = false;
  const uploading = new Map<string, Promise<{ cid: string }>>();

  const save = (): Promise<void> => {
    write = write
      .catch(() => undefined)
      .then(() => onCheckpoint?.(structuredClone(checkpoint)))
      .then(
        () => {
          saveFailed = false;
        },
        (error: unknown) => {
          saveFailed = true;
          throw error;
        }
      );
    return write;
  };

  /** Records the files the work publishes, before any of them uploads, for its progress. */
  const expectFiles = async (files: File[]) => {
    const hashes: string[] = [];
    for (const file of files) hashes.push((await identifyWorkFile(file)).contentHash);
    checkpoint.expectedHashes = hashes;
    await save();
  };

  const send = async (file: File, contentHash: string, id: string, context: FileUploadContext) => {
    // The last save failed: the work may have changed hands, or storage may be full. Saving
    // again first keeps what did upload, and stops here when it still cannot be recorded.
    if (saveFailed) await save();
    const { cid } = await uploadFileToIPFS(file, context);
    checkpoint.files[contentHash] = { attachmentId: id, contentHash, cid };
    await save();
    return { cid };
  };

  const upload = async (file: File, context: FileUploadContext): Promise<{ cid: string }> => {
    const { id, contentHash } = await identifyWorkFile(file);
    const cached = checkpoint.files[contentHash];
    if (cached) {
      await save();
      return { cid: cached.cid };
    }
    const current = uploading.get(contentHash);
    if (current) return current;
    const sending = send(file, contentHash, id, context).finally(() =>
      uploading.delete(contentHash)
    );
    uploading.set(contentHash, sending);
    return sending;
  };

  return { save, expectFiles, upload };
}
