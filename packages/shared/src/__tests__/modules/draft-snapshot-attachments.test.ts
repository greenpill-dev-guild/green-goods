import "fake-indexeddb/auto";

import { type IDBPDatabase, openDB } from "idb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftConnection } from "../../modules/job-queue/draft-connection";
import { draftDB } from "../../modules/job-queue/draft-db";
import { identifyWorkFile, restoreWorkFile } from "../../modules/work/work-attachments";
import type { DraftImage, MissingDraftAttachment, WorkDraftRecord } from "../../types/job-queue";

const ACCOUNT = "0x5555555555555555555555555555555555555555";
const CHAIN = 11155111;
const DRAFT = "attachment-writes";
const PHOTO_BYTES = 4096;

function photo(name: string, fill: number): File {
  return new File([new Uint8Array(PHOTO_BYTES).fill(fill)], name, { type: "image/jpeg" });
}

function save(
  data: Partial<WorkDraftRecord>,
  media: File[],
  {
    isCurrent = () => true,
    missing = [],
    audio = [],
  }: { isCurrent?: () => boolean; missing?: MissingDraftAttachment[]; audio?: File[] } = {}
) {
  return draftDB.saveSnapshot(ACCOUNT, CHAIN, DRAFT, data, media, audio, isCurrent, missing);
}

const names = async () => (await draftDB.getImagesForDraft(DRAFT)).map((entry) => entry.file.name);
const feedback = async () => (await draftDB.getDraft(DRAFT))?.feedback;

/** What crosses the IndexedDB boundary for the attachment store, whatever Dexie calls to do it. */
function watchAttachmentStore() {
  const traffic = { rowsRead: 0, bytesRead: 0, rowsWritten: 0, bytesWritten: 0, rowsDeleted: 0 };
  const size = (row: DraftImage) => row?.fileData?.data?.byteLength ?? 0;
  const isAttachments = (source: IDBObjectStore | IDBIndex) =>
    ("objectStore" in source ? source.objectStore.name : source.name) === "draft_images";
  const read = (rows: DraftImage[]) => {
    traffic.rowsRead += rows.length;
    traffic.bytesRead += rows.reduce((sum, row) => sum + size(row), 0);
  };
  for (const type of [IDBObjectStore, IDBIndex]) {
    const proto = type.prototype as IDBObjectStore;
    for (const method of ["get", "getAll", "openCursor"] as const) {
      const original = proto[method] as (...args: unknown[]) => IDBRequest;
      vi.spyOn(proto, method).mockImplementation(function (
        this: IDBObjectStore,
        ...args: unknown[]
      ) {
        const request = original.apply(this, args);
        if (isAttachments(this))
          request.addEventListener("success", () => {
            const { result } = request;
            if (method === "getAll") read(result);
            else if (result) read([method === "openCursor" ? result.value : result]);
          });
        return request as never;
      });
    }
  }
  for (const method of ["put", "add"] as const) {
    const original = IDBObjectStore.prototype[method];
    vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (isAttachments(this)) {
        traffic.rowsWritten++;
        traffic.bytesWritten += size(args[0]);
      }
      return original.apply(this, args);
    });
  }
  const remove = IDBObjectStore.prototype.delete;
  vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    if (isAttachments(this)) traffic.rowsDeleted++;
    return remove.apply(this, args);
  });
  return traffic;
}

const UNTOUCHED = { rowsRead: 0, bytesRead: 0, rowsWritten: 0, bytesWritten: 0, rowsDeleted: 0 };

/** A page load: nothing in memory survives, so files come back from the database. */
async function reload(): Promise<{ files: File[]; missing: MissingDraftAttachment[] }> {
  (await draftConnection.init()).close();
  const missing: MissingDraftAttachment[] = [];
  const images = await draftDB.getImagesForDraft(DRAFT, (item) => missing.push(item));
  return { files: images.map((entry) => entry.file), missing };
}

describe("draft attachments across saves", () => {
  let raw: IDBPDatabase;

  beforeEach(async () => {
    await draftDB.init();
    raw = await openDB("green-goods-drafts");
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    raw.close();
    await draftDB.deleteDraft(DRAFT);
  });

  it.each([0, 5])("saves ten text edits with %i photos without touching a file", async (count) => {
    const photos = Array.from({ length: count }, (_, index) => photo(`${index}.jpg`, index + 1));
    const voice = new File(["voice"], "voice.webm", { type: "audio/webm" });
    const audio = count ? [voice] : [];
    const first = await save({ feedback: "start" }, photos, { audio });
    const traffic = watchAttachmentStore();

    for (let edit = 1; edit <= 10; edit++)
      await save({ feedback: `edit ${edit}` }, photos, { audio });

    expect(traffic).toEqual(UNTOUCHED);
    vi.restoreAllMocks();
    const draft = await draftDB.getDraft(DRAFT);
    expect(draft).toMatchObject({ feedback: "edit 10", revision: 11 });
    // Ten changes to the words are still ten changes to the work.
    expect(draft?.contentRevision).toBe((first.contentRevision ?? 0) + 10);
    expect(await names()).toEqual([...photos, ...audio].map((file) => file.name));
  });

  it("keeps the latest text and photos through an offline reload, still without a write", async () => {
    const photos = [photo("a.jpg", 1), photo("b.jpg", 2)];
    await save({ feedback: "start" }, photos);
    await save({ feedback: "typed offline" }, photos);

    const { files } = await reload();
    expect(await feedback()).toBe("typed offline");
    expect(files.map((file) => file.name)).toEqual(["a.jpg", "b.jpg"]);
    expect(new Uint8Array(await files[1].arrayBuffer())).toEqual(
      new Uint8Array(PHOTO_BYTES).fill(2)
    );

    const traffic = watchAttachmentStore();
    await save({ feedback: "typed after reload" }, files);
    expect(traffic).toEqual(UNTOUCHED);
  });

  it("writes only the photos that were added, moved or removed", async () => {
    const [a, b, c, d] = ["a", "b", "c", "d"].map((name, i) => photo(`${name}.jpg`, i + 1));
    await save({ feedback: "note" }, [a, b, c]);
    const traffic = watchAttachmentStore();

    await save({ feedback: "note" }, [a, b, c, d]);
    expect(traffic).toEqual({ ...UNTOUCHED, rowsWritten: 1, bytesWritten: PHOTO_BYTES });

    await save({ feedback: "note" }, [b, a, c, d]);
    expect(traffic).toMatchObject({ rowsRead: 0, rowsWritten: 3, rowsDeleted: 0 });

    await save({ feedback: "note" }, [b, a, c]);
    expect(traffic).toMatchObject({ rowsRead: 0, rowsWritten: 3, rowsDeleted: 1 });

    vi.restoreAllMocks();
    expect(await names()).toEqual(["b.jpg", "a.jpg", "c.jpg"]);
    expect((await draftDB.getDraft(DRAFT))?.contentRevision).toBe(4);
  });

  it("leaves the last draft whole when a save is cancelled, then writes what it left out", async () => {
    const [a, b] = [photo("a.jpg", 1), photo("b.jpg", 2)];
    await save({ feedback: "kept" }, [a]);

    // Superseded only after the rows were written: the last check has to undo them.
    const writes = watchAttachmentStore();
    await expect(
      save({ feedback: "dropped" }, [b, a], { isCurrent: () => writes.rowsWritten === 0 })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(writes.rowsWritten).toBeGreaterThan(0);
    vi.restoreAllMocks();
    expect(await feedback()).toBe("kept");
    expect(await names()).toEqual(["a.jpg"]);

    await save({ feedback: "again" }, [b, a]);
    expect(await feedback()).toBe("again");
    expect(await names()).toEqual(["b.jpg", "a.jpg"]);
  });

  it.each([
    ["recovers", 1],
    ["keeps the last draft whole", 2],
  ])("%s when storage is full on %i attempts", async (_, failures) => {
    const [a, b] = [photo("a.jpg", 1), photo("b.jpg", 2)];
    await save({ feedback: "before" }, [a]);
    const put = IDBObjectStore.prototype.put;
    let left = failures;
    const full = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      // The draft row goes last, so the new photo is already in the transaction.
      if (this.name === "drafts" && left-- > 0)
        throw new DOMException("full", "QuotaExceededError");
      return put.apply(this, args);
    });
    const attempt = save({ feedback: "after" }, [a, b]);
    if (failures === 1) await attempt;
    else {
      await expect(attempt).rejects.toMatchObject({ name: "QuotaExceededError" });
      full.mockRestore();
      expect(await feedback()).toBe("before");
      expect(await names()).toEqual(["a.jpg"]);
      await save({ feedback: "after" }, [a, b]);
    }
    expect(await feedback()).toBe("after");
    expect(await names()).toEqual(["a.jpg", "b.jpg"]);
  });

  it("keeps a missing photo's row through text edits, and stores the same photo picked again", async () => {
    const [a, b] = [photo("a.jpg", 1), photo("b.jpg", 2)];
    await save({ feedback: "start" }, [a, b]);
    const lost = await identifyWorkFile(b);
    const row = await raw.get("draft_images", lost.id);
    await raw.put("draft_images", { ...row, fileData: { ...row.fileData, data: undefined } });

    const { files, missing } = await reload();
    expect(missing).toEqual([{ id: lost.id, name: "b.jpg", order: 1, kind: "media" }]);
    const traffic = watchAttachmentStore();
    await save({ feedback: "text while missing" }, files, { missing });
    expect(traffic).toEqual(UNTOUCHED);
    vi.restoreAllMocks();
    expect(await raw.get("draft_images", lost.id)).toBeDefined();
    expect(await draftDB.getDraft(DRAFT)).toMatchObject({
      feedback: "text while missing",
      missingAttachments: missing,
      attachmentCount: 2,
    });

    // The same ID and the same bytes as the row that cannot be read: only a write mends it.
    const again = restoreWorkFile(lost.fileData, lost.id, lost.contentHash);
    await save({ feedback: "mended" }, [...files, again]);
    const mended = await reload();
    expect(mended.missing).toEqual([]);
    expect(mended.files.map((file) => file.name)).toEqual(["a.jpg", "b.jpg"]);
    expect(await feedback()).toBe("mended");
  });

  it.each([
    { name: "renamed.jpg" },
    { type: "image/png" },
  ])("preserves the selected file metadata when a second tab changes %o", async (change) => {
    const original = photo("a.jpg", 1);
    await save({}, [original]);
    const { id, contentHash, fileData } = await identifyWorkFile(original);
    const replacement = restoreWorkFile({ ...fileData, ...change }, id, contentHash);
    await save({}, [replacement]);
    expect((await reload()).files[0]).toMatchObject(change);
    await save({ feedback: "first tab" }, [original]);
    expect((await reload()).files[0]).toMatchObject({ name: original.name, type: original.type });
  });

  it("stops trusting the manifest once an earlier build has saved the draft", async () => {
    const [a, b] = [photo("a.jpg", 1), photo("b.jpg", 2)];
    await save({ feedback: "new build" }, [a, b]);
    // An earlier build swaps the photos and carries the manifest it does not know along.
    const draft = await raw.get("drafts", DRAFT);
    for (const row of await raw.getAllFromIndex("draft_images", "draftId", DRAFT))
      await raw.put("draft_images", { ...row, order: 1 - row.order });
    await raw.put("drafts", { ...draft, feedback: "old build", revision: draft.revision + 1 });

    const { files } = await reload();
    expect(files.map((file) => file.name)).toEqual(["b.jpg", "a.jpg"]);
    // Back to the order the stale manifest describes: trusting it would skip this change.
    await save({ feedback: "new build again" }, [files[1], files[0]]);
    expect(await names()).toEqual(["a.jpg", "b.jpg"]);
  });
});
