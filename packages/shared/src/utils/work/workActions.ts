import { mediaResourceManager } from "../../modules/job-queue/media-resource-manager";
import { resolveIPFSUrl } from "../../modules/data/ipfs/resolve";
import { SW_CACHES } from "../../modules/app/service-worker-protocol";
import { connectivityStore } from "../../stores/connectivity";
import { shareLink } from "../app/clipboard";

/**
 * Utility functions for work-related actions like download
 */

export interface WorkData {
  id: string;
  title: string;
  description?: string;
  status: string;
  createdAt: number;
  media: string[];
  metadata?: unknown;
  feedback?: string;
  gardenId: string;
}

/**
 * Downloads work metadata as JSON
 */
export function downloadWorkData(work: WorkData): void {
  const workData = {
    id: work.id,
    title: work.title,
    description: work.description,
    status: work.status,
    createdAt: new Date(work.createdAt).toISOString(),
    feedback: work.feedback,
    gardenId: work.gardenId,
    metadata: work.metadata,
    mediaCount: work.media?.length || 0,
  };

  const blob = new Blob([JSON.stringify(workData, null, 2)], {
    type: "application/json",
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `work-${work.id}-data.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function saveMedia(url: string, filename: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

export async function downloadWorkMedia(work: WorkData): Promise<void> {
  if (!work.media || work.media.length === 0) return;

  if (!connectivityStore.getSnapshot()) {
    // A new tab on a remote origin cannot read this app's Cache Storage.
    // Materialize verified originals locally before handing them to the browser.
    const owner = `work-download-${crypto.randomUUID()}`;
    try {
      const urls = await Promise.all(
        work.media.map(async (source) => {
          if (/^(blob:|data:)/.test(source)) return source;
          const url = resolveIPFSUrl(source);
          // The worker reads the legacy prepared-media cache too, so a photo
          // still sitting only there is genuinely offline-available. Leaving it
          // out reported "not available" for a file already on the device.
          for (const name of [SW_CACHES.IMAGES, SW_CACHES.MEDIA, SW_CACHES.LEGACY_PREPARED_MEDIA]) {
            const response = await (await caches.open(name)).match(url);
            if (!response?.ok || response.type === "opaque") continue;
            const blob = await response.blob();
            if (blob.size === 0) continue;
            return mediaResourceManager.createUrl(
              new File([blob], "work-media", { type: blob.type }),
              owner
            );
          }
          throw new Error("Original media is not available offline");
        })
      );
      for (const [index, url] of urls.entries()) {
        saveMedia(url, `work-${work.id}-media-${index + 1}`);
      }
    } finally {
      setTimeout(() => mediaResourceManager.cleanupUrls(owner), 1_000);
    }
    return;
  }

  // Browsers can ignore download on cross-origin links. Fetch one original at a
  // time so a large submission does not need every file in memory at once.
  const failures: unknown[] = [];
  for (const [index, source] of work.media.entries()) {
    const suffix = work.media.length === 1 ? "" : `-${index + 1}`;
    const filename = `work-${work.id}-media${suffix}`;
    try {
      if (/^(blob:|data:)/.test(source)) saveMedia(source, filename);
      else await saveRemoteMedia(source, filename);
    } catch (error) {
      failures.push(error);
    }
    if (index + 1 < work.media.length) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (failures.length) throw new AggregateError(failures, "Work media download failed");
}

async function saveRemoteMedia(source: string, filename: string): Promise<void> {
  const response = await fetch(resolveIPFSUrl(source), { signal: AbortSignal.timeout(90_000) });
  if (!response.ok) throw new Error("Media request failed", { cause: "http" });
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  // Work media contains photos and videos. Text documents live separately in the metadata.
  if (
    type &&
    [
      "text/html",
      "application/xhtml+xml",
      "text/plain",
      "application/json",
      "application/problem+json",
    ].includes(type)
  )
    throw new Error("Gateway returned an error document", { cause: "document" });
  const blob = await response.blob();
  if (!blob.size) throw new Error("Empty media file", { cause: "empty" });
  const owner = `work-download-${crypto.randomUUID()}`;
  try {
    const url = mediaResourceManager.createUrl(
      new File([blob], filename, { type: blob.type }),
      owner
    );
    saveMedia(url, filename);
  } finally {
    setTimeout(() => mediaResourceManager.cleanupUrls(owner), 1_000);
  }
}

/**
 * Shares work using the Web Share API or copies to clipboard
 */
export async function shareWork(work: WorkData): Promise<void> {
  const url = new URL(window.location.href);
  const path = `/home/${encodeURIComponent(work.gardenId)}/work/${encodeURIComponent(work.id)}`;
  // Hash-router builds keep the gateway path; HTTPS builds use the app route directly.
  if (url.hash.startsWith("#/")) {
    url.hash = path;
  } else {
    url.pathname = path;
    url.hash = "";
  }
  url.search = "";
  await shareLink({
    title: work.title || `Work ${work.id}`,
    text: work.description || work.feedback || `Check out this work from garden ${work.gardenId}`,
    url: url.toString(),
  });
}
