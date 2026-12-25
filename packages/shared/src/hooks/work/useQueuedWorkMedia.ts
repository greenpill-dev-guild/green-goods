import { useEffect, useMemo, useState } from "react";
import { logger } from "../../modules/app/logger";
import { jobQueueDB } from "../../modules/job-queue/db";
import { isHeicFile, isWorkDocument } from "../../modules/work/work-attachments";
import type { Work } from "../../types/domain";
import type { QueuedAttachment } from "../../types/job-queue";
import { useLiveQuery } from "../utils/useLiveQuery";
import { useWorkPreviewUrls } from "./useWorkImages";

/** How far outside the screen a row still counts as nearby: about three rows. */
const NEARBY = "300px 0px";
const NO_FILES: File[] = [];

type NamedFile = Pick<File, "name" | "type">;

/**
 * A photo still waiting to convert has no preview a browser can draw, and a document is no
 * picture: it lists by name once the work is published.
 */
const isPreviewable = (file: NamedFile) => !isHeicFile(file) && !isWorkDocument(file);
/** A video or a voice note counts as media, but only a picture can lead a row. */
const isThumbnail = (file: NamedFile) => isPreviewable(file) && file.type.startsWith("image/");

/** The queue job a work row stands for, or null for work already on the record. */
function queuedJobId(work: Pick<Work, "id" | "media"> | undefined): string | null {
  return work && work.media.length === 0 && !work.id.startsWith("0x") ? work.id : null;
}

/** Whether an element is on or near the screen. Without an observer everything counts as near. */
function useNearScreen(element: HTMLElement | null, enabled: boolean): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!element || !enabled) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    // Lists scroll inside a sheet, whose edge clips a row before `rootMargin` applies;
    // `scrollMargin` widens that edge where the browser has it.
    const options: IntersectionObserverInit & { scrollMargin?: string } = {
      rootMargin: NEARBY,
      scrollMargin: NEARBY,
    };
    const observer = new IntersectionObserver((entries) => {
      const latest = entries.at(-1);
      if (latest) setNear(latest.isIntersecting);
    }, options);
    observer.observe(element);
    return () => {
      observer.disconnect();
      setNear(false);
    };
  }, [element, enabled]);
  return near;
}

/** The first picture among a job's files, and the files' names and types when they were read. */
async function readThumbnail(
  jobId: string,
  attachments: QueuedAttachment[] | null
): Promise<{ file: File | null; count: number }> {
  if (attachments) {
    const first = attachments.find(isThumbnail);
    return {
      file: first ? await jobQueueDB.getImageFile(first.id) : null,
      count: attachments.filter(isPreviewable).length,
    };
  }
  // Queued by a build that kept no record of the files, so they have to be read to choose one.
  const files = (await jobQueueDB.getImagesForJob(jobId)).map((image) => image.file);
  return {
    file: files.find(isThumbnail) ?? null,
    count: files.filter(isPreviewable).length,
  };
}

/**
 * A queued work's row: how many media files it holds, and its first photo, read from the queue
 * only while the row is on or near the screen and released once it leaves. Put `ref` on the row.
 * Work already on the record reads nothing.
 */
export function useQueuedWorkThumbnail(work: Pick<Work, "id" | "media">): {
  ref: (element: HTMLElement | null) => void;
  url: string | null;
  count: number;
} {
  // Held in state, not a ref object: a row that gains or loses its action changes element.
  const [element, setElement] = useState<HTMLElement | null>(null);
  const jobId = queuedJobId(work);
  const near = useNearScreen(element, jobId !== null);
  const { data: attachments } = useLiveQuery(jobId, () => jobQueueDB.observeAttachments(jobId!));
  // Every write to the job re-emits its record; only a different description is read again.
  const described = attachments === undefined ? undefined : JSON.stringify(attachments);
  const [read, setRead] = useState<{ file: File | null; count: number } | null>(null);

  useEffect(() => {
    if (!jobId || !near || described === undefined) return;
    let active = true;
    readThumbnail(jobId, JSON.parse(described) as QueuedAttachment[] | null)
      .then((value) => {
        if (active) setRead(value);
      })
      .catch((error: unknown) => {
        logger.warn("[useQueuedWorkThumbnail] Could not read a queued photo", { error, jobId });
      });
    return () => {
      active = false;
      setRead(null);
    };
  }, [jobId, near, described]);

  const file = read?.file ?? null;
  const files = useMemo(() => (file ? [file] : NO_FILES), [file]);
  const [url] = useWorkPreviewUrls(files);
  const count = attachments ? attachments.filter(isPreviewable).length : (read?.count ?? 0);
  return { ref: setElement, url: url || null, count };
}

/**
 * Every photo, video and voice note a queued work holds, in the order they were added, for the
 * page that opens it. Null for work already on the record, which carries its own media.
 */
export function useQueuedWorkMedia(work: Pick<Work, "id" | "media"> | undefined): string[] | null {
  const jobId = queuedJobId(work);
  const { data: images } = useLiveQuery(jobId, () => jobQueueDB.observeImagesForJob(jobId!));
  const files = useMemo(
    () => images?.map((image) => image.file).filter(isPreviewable) ?? NO_FILES,
    [images]
  );
  const urls = useWorkPreviewUrls(files);
  return useMemo(() => (jobId ? urls.filter(Boolean) : null), [jobId, urls]);
}
