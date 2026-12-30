/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const media = vi.hoisted(() => ({
  online: false,
  createUrl: vi.fn((_file: File, _owner: string) => "blob:verified-original"),
  cleanupUrls: vi.fn(),
}));
vi.mock("../../../stores/connectivity", () => ({
  connectivityStore: { getSnapshot: () => media.online },
}));
vi.mock("../../../modules/job-queue/media-resource-manager", () => ({
  mediaResourceManager: media,
}));
vi.mock("../../../modules/data/ipfs/resolve", () => ({ resolveIPFSUrl: (url: string) => url }));
import { downloadWorkMedia, type WorkData } from "../../../utils/work/workActions";
const work: WorkData = {
  id: "work",
  title: "Work",
  status: "pending",
  createdAt: 1,
  gardenId: "garden",
  media: ["https://gateway.test/original"],
};
let clicked: string[];
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  media.online = false;
  clicked = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    expect(this.target).toBe("");
    expect(this.download).toBeTruthy();
    clicked.push(this.href);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("downloads a verified original through a local blob and releases its bytes", async () => {
  vi.stubGlobal("caches", {
    open: vi.fn(async () => ({
      match: vi.fn(
        async () => new Response("original-bytes", { headers: { "content-type": "image/jpeg" } })
      ),
    })),
  });
  await downloadWorkMedia(work);
  expect(clicked).toEqual(["blob:verified-original"]);
  expect(media.createUrl).toHaveBeenCalledWith(
    expect.any(File),
    expect.stringContaining("work-download-")
  );
  // The file holds the original's bytes. jsdom's File turned Node's Blob into the 13 characters of
  // "[object Blob]", which the old assertion checked instead.
  const downloaded = media.createUrl.mock.calls[0][0];
  expect(downloaded.size).toBe("original-bytes".length);
  await expect(downloaded.text()).resolves.toBe("original-bytes");
  await vi.advanceTimersByTimeAsync(1_000);
  expect(media.cleanupUrls).toHaveBeenCalledTimes(1);
});
it("does not use a managed display preview as proof that the original is downloaded", async () => {
  const open = vi.fn(async (name: string) => ({
    match: vi.fn(async () => (name === "gg-offline-media" ? new Response("preview") : undefined)),
  }));
  vi.stubGlobal("caches", { open });
  await expect(downloadWorkMedia(work)).rejects.toThrow("Original media is not available offline");
  expect(clicked).toEqual([]);
  expect(open).not.toHaveBeenCalledWith("gg-offline-media");
});

it("saves cross-origin media from local bytes without opening another tab", async () => {
  media.online = true;
  const request = vi.fn(
    async () => new Response("photo", { headers: { "Content-Type": "image/jpeg" } })
  );
  vi.stubGlobal("fetch", request);
  await downloadWorkMedia(work);
  expect(request).toHaveBeenCalledWith(work.media[0], { signal: expect.any(AbortSignal) });
  expect(clicked).toEqual(["blob:verified-original"]);
  const [file, owner] = media.createUrl.mock.calls[0];
  expect(file.type).toBe("image/jpeg");
  await expect(file.text()).resolves.toBe("photo");
  await vi.advanceTimersByTimeAsync(1_000);
  expect(media.cleanupUrls).toHaveBeenCalledWith(owner);
});

it("rejects a failed gateway response without navigating to it", async () => {
  media.online = true;
  vi.stubGlobal("fetch", async () => new Response("unavailable", { status: 503 }));
  await expect(downloadWorkMedia(work)).rejects.toThrow();
  expect(clicked).toEqual([]);
});

it.each([
  "text/html; charset=utf-8",
  "text/plain",
  "application/json",
  "application/problem+json",
])("rejects a gateway error returned as %s with a successful status", async (type) => {
  media.online = true;
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response("Not found", {
        headers: { "Content-Type": type },
      })
  );
  await expect(downloadWorkMedia(work)).rejects.toThrow();
  expect(clicked).toEqual([]);
});

it("continues after an earlier request times out", async () => {
  media.online = true;
  const timeout = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(timeout.signal);
  const request = vi.fn(
    (_url: string, options: RequestInit) =>
      new Promise((_resolve, reject) => {
        if (options.signal) options.signal.onabort = () => reject(timeout.signal.reason);
      })
  );
  vi.stubGlobal("fetch", request);
  const result = expect(
    downloadWorkMedia({ ...work, media: [...work.media, "blob:next"] })
  ).rejects.toThrow();
  expect(request).toHaveBeenCalledWith(work.media[0], { signal: timeout.signal });
  timeout.abort();
  await vi.advanceTimersByTimeAsync(500);
  await result;
  expect(clicked).toEqual(["blob:next"]);
});

it("still saves later attachments when an earlier gateway response is empty", async () => {
  media.online = true;
  const request = vi
    .fn()
    .mockResolvedValueOnce(new Response("", { headers: { "Content-Type": "image/jpeg" } }))
    .mockResolvedValueOnce(new Response("photo", { headers: { "Content-Type": "image/jpeg" } }));
  vi.stubGlobal("fetch", request);
  const result = expect(
    downloadWorkMedia({ ...work, media: [...work.media, "https://gateway.test/next"] })
  ).rejects.toMatchObject({ errors: [expect.objectContaining({ message: "Empty media file" })] });
  await vi.advanceTimersByTimeAsync(500);
  await result;
  expect(request).toHaveBeenCalledTimes(2);
  expect(clicked).toEqual(["blob:verified-original"]);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(media.cleanupUrls).toHaveBeenCalledTimes(1);
});

it("downloads local and remote attachments in order without fetching the local URL", async () => {
  media.online = true;
  const request = vi.fn(
    async () => new Response("photo", { headers: { "Content-Type": "application/octet-stream" } })
  );
  vi.stubGlobal("fetch", request);
  const pending = downloadWorkMedia({ ...work, media: ["blob:local", ...work.media] });
  await vi.advanceTimersByTimeAsync(500);
  await pending;
  expect(request).toHaveBeenCalledTimes(1);
  expect(clicked).toEqual(["blob:local", "blob:verified-original"]);
});
