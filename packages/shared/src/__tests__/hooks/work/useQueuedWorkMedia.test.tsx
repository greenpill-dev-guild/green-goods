/** @vitest-environment happy-dom */
import "fake-indexeddb/auto";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const conversion = vi.hoisted(() => ({ convertHeicPhoto: vi.fn() }));
vi.mock("../../../modules/work/heic-conversion", () => conversion);

import { useQueuedWorkMedia, useQueuedWorkThumbnail } from "../../../hooks/work/useQueuedWorkMedia";
import { jobQueueDB } from "../../../modules/job-queue/db";
import { convertQueuedHeicMedia } from "../../../modules/job-queue/job-media-conversion";
import type { Address } from "../../../types/domain";

const USER = "0x1111111111111111111111111111111111111111" as Address;
const GARDEN = "0x2222222222222222222222222222222222222222" as Address;
const PHOTO_BYTES = 1000;

const photo = (name: string, type = "image/jpeg") =>
  new File([new Uint8Array(PHOTO_BYTES)], name, { type });
const photos = (count: number) => Array.from({ length: count }, (_, i) => photo(`${i}.jpg`));

/** Every file the store hands out, and every preview URL not yet released. */
let filesRead: string[] = [];
const live = new Map<string, string>();
const observers = new Set<{ element?: Element; notify: (near: boolean) => void }>();
const countRead = (row: { fileData?: { name: string } }) => {
  if (row?.fileData) filesRead.push(row.fileData.name);
  return row;
};

async function queueWork(files: File[]): Promise<string> {
  return jobQueueDB.addJob({
    kind: "work",
    payload: {
      clientWorkId: crypto.randomUUID(),
      actionUID: 1,
      gardenAddress: GARDEN,
      feedback: "",
      media: files,
    },
    chainId: 11155111,
    userAddress: USER,
  });
}

/** The job as a build before the attachment record left it. */
const forgetAttachments = (id: string) =>
  jobQueueDB.amendJob(id, (job) => {
    delete job.attachments;
  });

function Row({ id, asButton = false }: { id: string; asButton?: boolean }) {
  const { ref, url, count } = useQueuedWorkThumbnail({ id, media: [] });
  const Tag = asButton ? "button" : "div";
  return (
    <Tag ref={ref} data-testid={id} data-url={url ?? ""}>
      Queued work, {count} files
    </Tag>
  );
}

const move = (id: string, near: boolean) =>
  act(async () => {
    const element = screen.getByTestId(id);
    for (const observer of observers) if (observer.element === element) observer.notify(near);
  });
const shownFile = (id: string) => live.get(screen.getByTestId(id).dataset.url ?? "");
/** Long enough for a wrong read to have happened. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

beforeEach(async () => {
  conversion.convertHeicPhoto.mockReset();
  let next = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation((file) => {
    const url = `blob:${next++}`;
    live.set(url, (file as File).name);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void live.delete(url));
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      private entry: { element?: Element; notify: (near: boolean) => void };
      constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
        this.entry = { notify: (isIntersecting) => callback([{ isIntersecting }]) };
      }
      observe(element: Element) {
        this.entry.element = element;
        observers.add(this.entry);
      }
      disconnect() {
        observers.delete(this.entry);
      }
    }
  );
  const db = await jobQueueDB.init();
  db.job_images.hook("reading", countRead as never);
});

afterEach(async () => {
  cleanup();
  const db = await jobQueueDB.init();
  db.job_images.hook("reading").unsubscribe(countRead as never);
  await Promise.all([db.jobs.clear(), db.job_images.clear()]);
  filesRead = [];
  live.clear();
  observers.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a queued work's row", () => {
  it("reads nothing for rows off the screen, and one photo for each row near it", async () => {
    const ids = await Promise.all(Array.from({ length: 20 }, () => queueWork(photos(5))));
    render(ids.map((id) => <Row key={id} id={id} />));

    // Text and counts are there before, and without, any file read.
    await waitFor(() => expect(screen.getAllByText("Queued work, 5 files")).toHaveLength(20));
    await settle();
    expect(filesRead).toEqual([]);
    expect(live.size).toBe(0);

    await move(ids[0], true);
    await move(ids[1], true);
    await waitFor(() => expect(live.size).toBe(2));
    await settle();
    expect(filesRead).toEqual(["0.jpg", "0.jpg"]);
  });

  it("releases its photo when the row leaves and when it unmounts", async () => {
    const id = await queueWork(photos(2));
    const { unmount } = render(<Row id={id} />);
    await move(id, true);
    await waitFor(() => expect(shownFile(id)).toBe("0.jpg"));

    await move(id, false);
    await waitFor(() => expect(live.size).toBe(0));
    await move(id, true);
    await waitFor(() => expect(live.size).toBe(1));
    unmount();
    expect(live.size).toBe(0);
  });

  it("passes over documents, videos and unconverted photos without reading them", async () => {
    const id = await queueWork([
      new File(["%PDF-"], "plan.pdf", { type: "application/pdf" }),
      photo("waiting.heic", "image/heic"),
      photo("clip.mp4", "video/mp4"),
      photo("beds.jpg"),
    ]);
    render(<Row id={id} />);
    await move(id, true);
    await waitFor(() => expect(shownFile(id)).toBe("beds.jpg"));
    expect(filesRead).toEqual(["beds.jpg"]);
    expect(screen.getByTestId(id).textContent).toBe("Queued work, 2 files");
  });

  it("shows a photo once it converts, and keeps it through other writes to the job", async () => {
    const id = await queueWork([photo("waiting.heic", "image/heic")]);
    render(<Row id={id} />);
    await move(id, true);
    await settle();
    expect(filesRead).toEqual([]);

    conversion.convertHeicPhoto.mockResolvedValue({ status: "converted", file: photo("done.jpg") });
    await act(async () => {
      await convertQueuedHeicMedia((await jobQueueDB.getJob(id))!);
    });
    await waitFor(() => expect(shownFile(id)).toBe("done.jpg"));

    const { url } = screen.getByTestId(id).dataset;
    await act(() => jobQueueDB.markJobFailed(id, "offline"));
    await settle();
    expect(screen.getByTestId(id).dataset.url).toBe(url);
  });

  it("follows the row when it changes element, as it does on losing its Discard", async () => {
    const id = await queueWork(photos(1));
    const { rerender } = render(<Row id={id} />);
    await move(id, true);
    await waitFor(() => expect(shownFile(id)).toBe("0.jpg"));
    rerender(<Row id={id} asButton />);
    await move(id, true);
    await waitFor(() => expect(shownFile(id)).toBe("0.jpg"));
  });

  it("reads a job from an older build only once its row is near", async () => {
    const id = await queueWork(photos(3));
    await forgetAttachments(id);
    render(<Row id={id} />);
    await settle();
    expect(filesRead).toEqual([]);

    await move(id, true);
    await waitFor(() => expect(shownFile(id)).toBe("0.jpg"));
    expect(screen.getByTestId(id).textContent).toBe("Queued work, 3 files");
    expect(live.size).toBe(1);
  });

  it("reads nothing for work already on the record", async () => {
    const getImage = vi.spyOn(jobQueueDB, "getImageFile");
    const observe = vi.spyOn(jobQueueDB, "observeAttachments");
    render(<Row id="0xabc" />);
    await settle();
    expect(getImage).not.toHaveBeenCalled();
    expect(observe).not.toHaveBeenCalled();
  });
});

describe("a queued work's page", () => {
  it("reads that work's files alone, in order, refreshes a converted one, and releases them", async () => {
    await queueWork(photos(5));
    const id = await queueWork([
      photo("a.jpg"),
      photo("b.heic", "image/heic"),
      new File(["notes"], "notes.txt", { type: "text/plain" }),
      photo("c.mp4", "video/mp4"),
    ]);
    const work = { id, media: [] };
    const { result, unmount } = renderHook(() => useQueuedWorkMedia(work));
    const shown = () => result.current?.map((url) => live.get(url));
    await waitFor(() => expect(shown()).toEqual(["a.jpg", "c.mp4"]));
    expect(filesRead).not.toContain("0.jpg");

    conversion.convertHeicPhoto.mockResolvedValue({ status: "converted", file: photo("b.jpg") });
    await act(async () => {
      await convertQueuedHeicMedia((await jobQueueDB.getJob(id))!);
    });
    await waitFor(() => expect(shown()).toEqual(["a.jpg", "b.jpg", "c.mp4"]));
    expect(live.size).toBe(3);

    unmount();
    expect(live.size).toBe(0);
  });

  it("leaves work on the record with its own media", () => {
    const work = { id: "0xabc", media: ["bafy"] };
    expect(renderHook(() => useQueuedWorkMedia(work)).result.current).toBeNull();
  });
});
