import type { Address } from "../../types/domain";
import type {
  DraftAttachmentSummary,
  DraftImage,
  MissingDraftAttachment,
  WorkDraftRecord,
} from "../../types/job-queue";
import { retryOnceAfterQuotaCleanup } from "../../utils/storage/quota";
import { identifyWorkFile, isHeicFile, roundWorkLocation } from "../work/work-attachments";
import type { DraftDatabase } from "./draft-connection";
import { computeFirstIncompleteStep, isWorkDraft } from "./draft-state";

/** Work drafts one account may keep on one chain. */
export const MAX_DRAFTS_PER_USER = 20;

/**
 * The draft each file is known to be stored under: it was read from that draft's
 * row, or a save that wrote it there committed. A photo picked again for a row
 * that cannot be read takes that row's ID, and can match its hash, so ID and
 * hash alone never show that the stored bytes are good.
 */
const storedUnder = new WeakMap<File, string>();

/** Record that `file` is stored, readable, under this draft. */
export function markAttachmentStored(file: File, draftId: string): void {
  storedUnder.set(file, draftId);
}

function summarize({ id, kind, order, contentHash, fileData }: DraftImage): DraftAttachmentSummary {
  return { id, kind, order, contentHash, name: fileData?.name, type: fileData?.type };
}

/**
 * The draft's stored attachments, from its manifest when that still describes
 * them. The files are loaded only for a draft another writer changed: an earlier
 * build moves the revision on, and the single-attachment writes change the IDs.
 */
async function readStoredAttachments(
  db: DraftDatabase,
  draftId: string,
  draft: WorkDraftRecord | undefined
): Promise<DraftAttachmentSummary[]> {
  const rows = db.draft_images.where("draftId").equals(draftId);
  const ids = new Set(await rows.primaryKeys());
  if (!ids.size) return [];
  const manifest = draft?.attachmentManifest;
  if (
    manifest &&
    manifest.revision === draft.revision &&
    manifest.attachments.length === ids.size &&
    manifest.attachments.every((entry) => ids.has(entry.id))
  )
    return manifest.attachments;
  return (await rows.toArray()).map(summarize);
}

function inKeyOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inKeyOrder);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : 1))
      .map(([key, entry]) => [key, inKeyOrder(entry)])
  );
}

/**
 * The work a draft holds, as text two saves are compared by. It leaves out
 * where the person is in the flow, and reads an answer left empty as one not
 * given, so reopening a draft and stepping through it is not a change.
 */
function workContent(draft: WorkDraftRecord, attachments: DraftAttachmentSummary[]): string {
  const empty = (value: unknown) =>
    value === null ||
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && !value.length);
  const given = ([, value]: [string, unknown]) => !empty(value);
  return JSON.stringify(
    inKeyOrder({
      garden: draft.gardenAddress?.toLowerCase() ?? null,
      action: draft.actionUID ?? null,
      feedback: draft.feedback ?? "",
      details: Object.fromEntries(Object.entries(draft.details ?? {}).filter(given)),
      minutes: draft.timeSpentMinutes || null,
      tags: draft.tags ?? [],
      location: draft.location ?? null,
      missing: (draft.missingAttachments ?? []).map((item) => item.id).sort(),
      attachments: attachments
        .map(
          (entry) => `${entry.order ?? 0}:${entry.kind ?? "media"}:${entry.contentHash ?? entry.id}`
        )
        .sort(),
    })
  );
}

/**
 * Save one revision of a work draft with its attachments in a single
 * transaction. Attachments already stored as they are stay untouched, neither
 * loaded nor written. `isCurrent` lets a superseded save abort before it commits.
 */
export async function saveDraftSnapshot(
  db: DraftDatabase,
  userAddress: Address,
  chainId: number,
  draftId: string,
  data: Partial<WorkDraftRecord>,
  media: File[],
  audio: File[],
  isCurrent: () => boolean = () => true,
  retainedUnreadable: Array<string | MissingDraftAttachment> = []
): Promise<WorkDraftRecord> {
  const missing = retainedUnreadable.filter(
    (item): item is MissingDraftAttachment => typeof item !== "string"
  );
  const retainedUnreadableIds = retainedUnreadable.map((item) =>
    typeof item === "string" ? item : item.id
  );
  const files = [...media, ...audio];
  const entries: DraftImage[] = [];
  let slot = 0;
  for (const [order, file] of files.entries()) {
    const attachment = await identifyWorkFile(file);
    entries.push({
      ...attachment,
      draftId,
      kind: order < media.length ? "media" : "audio",
      order: (() => {
        while (missing.some((item) => item.order === slot)) slot++;
        return slot++;
      })(),
      createdAt: Date.now(),
    });
  }
  if (!isCurrent()) throw new DOMException("Draft changed", "AbortError");
  const inPlace = new Set(
    entries.filter((_, index) => storedUnder.get(files[index]) === draftId).map(({ id }) => id)
  );
  const record = await retryOnceAfterQuotaCleanup(() =>
    db.transaction("rw", db.drafts, db.draft_images, db.active_drafts, async () => {
      const previous = await db.drafts.get(draftId);
      if (previous && !isWorkDraft(previous)) throw new Error("draft-kind-conflict");
      if (
        previous &&
        (previous.userAddress.toLowerCase() !== userAddress.toLowerCase() ||
          previous.chainId !== chainId)
      )
        throw new Error("draft-owner");
      const owned = (await db.drafts.toArray())
        .filter(isWorkDraft)
        .filter((item) => item.userAddress.toLowerCase() === userAddress.toLowerCase());
      if (
        !previous &&
        owned.filter((draft) => draft.chainId === chainId).length >= MAX_DRAFTS_PER_USER
      )
        throw new Error("draft-limit");
      if (!isCurrent()) throw new DOMException("Draft changed", "AbortError");
      const revision = (previous?.revision ?? 0) + 1;
      const next: WorkDraftRecord = {
        gardenAddress: null,
        actionUID: null,
        feedback: "",
        details: {},
        currentStep: "intro",
        firstIncompleteStep: "intro",
        ...previous,
        ...data,
        kind: "work",
        id: draftId,
        userAddress,
        chainId,
        missingAttachments: missing,
        tags: data.tags ?? [],
        location: roundWorkLocation(data.location),
        // A snapshot that doesn't mention the promise keeps the draft's; null unlinks it.
        linkIntent: data.linkIntent === undefined ? previous?.linkIntent : data.linkIntent,
        clientWorkId: previous?.clientWorkId ?? data.clientWorkId ?? crypto.randomUUID(),
        uploadCheckpoint: previous?.uploadCheckpoint ?? data.uploadCheckpoint,
        revision,
        createdAt: previous?.createdAt ?? Date.now(),
        updatedAt: Date.now(),
      };
      // A HEIC photo waiting to convert has no preview a browser can draw.
      const thumbnail = entries.find(
        (entry) =>
          entry.kind === "media" &&
          entry.fileData.type.startsWith("image/") &&
          !isHeicFile(entry.fileData)
      );
      next.thumbnail = thumbnail
        ? { attachmentId: thumbnail.id, contentHash: thumbnail.contentHash }
        : null;
      next.attachmentCount = media.length + retainedUnreadableIds.length;
      next.details = Object.fromEntries(
        Object.entries(next.details ?? {}).filter(([key]) => key !== "_location")
      );
      next.firstIncompleteStep = computeFirstIncompleteStep(next, media.length > 0);
      const old = await readStoredAttachments(db, draftId, previous);
      const saved = new Set(entries.map((entry) => entry.id));
      const kept = old.filter(
        (entry) => retainedUnreadableIds.includes(entry.id) && !saved.has(entry.id)
      );
      const attachments = [...entries.map(summarize), ...kept];
      next.attachmentManifest = { revision, attachments };
      next.contentRevision =
        (previous?.contentRevision ?? 0) +
        (previous && workContent(previous, old) === workContent(next, attachments) ? 0 : 1);
      const retained = new Set(attachments.map((entry) => entry.id));
      const removed = old.filter((entry) => !retained.has(entry.id)).map((entry) => entry.id);
      const storedById = new Map(old.map((entry) => [entry.id, entry]));
      const changed = entries.filter((entry) => {
        const stored = storedById.get(entry.id);
        return !(
          stored &&
          inPlace.has(entry.id) &&
          stored.contentHash === entry.contentHash &&
          stored.name === entry.fileData.name &&
          stored.type === entry.fileData.type &&
          stored.kind === entry.kind &&
          stored.order === entry.order
        );
      });
      if (removed.length) await db.draft_images.bulkDelete(removed);
      if (changed.length) await db.draft_images.bulkPut(changed);
      await db.drafts.put(next);
      await db.active_drafts.put({ scope: `${userAddress.toLowerCase()}:${chainId}`, draftId });
      if (!isCurrent()) throw new DOMException("Draft changed", "AbortError");
      return next;
    })
  );
  // Only now: an aborted save leaves its files unwritten, and the next one must write them.
  for (const file of files) markAttachmentStored(file, draftId);
  return record;
}
