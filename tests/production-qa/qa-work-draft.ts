// A Work draft as the App keeps it on this device, for the Lane A App cases that resume, damage or
// link one (app-work-media.writes.ts, app-linked-work.writes.ts): small photos the composer takes,
// and the draft's rows in the App's own IndexedDB (green-goods-drafts).
import { deflateSync } from "node:zlib";
import type { Page } from "@playwright/test";

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    let c = (crc ^ byte) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A 16-pixel-square PNG of one color: a real photo the composer decodes, distinct per color. */
export function photo(name: string, [r, g, b]: [number, number, number]) {
  const size = 16;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolor
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(size).fill([r, g, b]).flat())]);
  const buffer = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array(size).fill(row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return { name, mimeType: "image/png", buffer };
}

/** The signed-in account's active Work draft on this device, and how many photos it keeps. */
export async function activeDraft(page: Page): Promise<{ draftId: string; photos: number } | null> {
  return page.evaluate(
    () =>
      new Promise<{ draftId: string; photos: number } | null>((resolve, reject) => {
        const open = indexedDB.open("green-goods-drafts");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const active = db.transaction("active_drafts", "readonly").objectStore("active_drafts");
          const all = active.getAll();
          all.onerror = () => reject(all.error);
          all.onsuccess = () => {
            const draftId = (all.result as { draftId?: string }[]).find(
              (row) => row.draftId
            )?.draftId;
            if (!draftId) return resolve(null);
            const images = db.transaction("draft_images", "readonly").objectStore("draft_images");
            const rows = images.index("draftId").getAll(draftId);
            rows.onerror = () => reject(rows.error);
            rows.onsuccess = () =>
              resolve({
                draftId,
                photos: (rows.result as { kind: string }[]).filter((row) => row.kind === "media")
                  .length,
              });
          };
        };
      })
  );
}

/**
 * Makes the draft's stored photos unreadable as images while their bytes still load, the way a
 * damaged file does: the App then marks each one "Preview failed". Returns how many it damaged.
 */
export async function damageDraftPhotos(page: Page, draftId: string): Promise<number> {
  return page.evaluate(
    (id) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open("green-goods-drafts");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction("draft_images", "readwrite");
          const store = tx.objectStore("draft_images");
          const rows = store.index("draftId").getAll(id);
          let damaged = 0;
          rows.onsuccess = () => {
            for (const row of rows.result as {
              kind: string;
              fileData: { data: ArrayBuffer };
            }[]) {
              if (row.kind !== "media") continue;
              row.fileData = {
                ...row.fileData,
                data: new TextEncoder().encode("not an image").buffer as ArrayBuffer,
              };
              store.put(row);
              damaged++;
            }
          };
          tx.oncomplete = () => resolve(damaged);
          tx.onerror = () => reject(tx.error);
        };
      }),
    draftId
  );
}
