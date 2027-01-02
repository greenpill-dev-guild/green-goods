/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  compress: vi.fn(),
  track: vi.fn(),
}));

vi.mock("browser-image-compression", () => ({ default: mocks.compress }));
vi.mock("../../../modules/app/posthog", () => ({ track: mocks.track }));

import { imageCompressor } from "../../../utils/work/image-compression";

const photo = (name: string, bytes: string) => new File([bytes], name, { type: "image/jpeg" });

beforeEach(() => {
  mocks.compress.mockReset();
  mocks.track.mockReset();
});

describe("work image compression", () => {
  it("returns the compressed file and reports progress with its source name", async () => {
    const original = photo("garden.jpg", "0123456789");
    const smaller = photo("garden.jpg", "small");
    const onProgress = vi.fn();
    mocks.compress.mockResolvedValue(smaller);

    await expect(
      imageCompressor.compressImage(original, { maxSizeMB: 0.5 }, onProgress)
    ).resolves.toMatchObject({
      file: smaller,
      originalSize: 10,
      compressedSize: 5,
      compressionRatio: 50,
    });
    const [, options] = mocks.compress.mock.calls[0] as [File, { onProgress: (n: number) => void }];
    expect(options).toMatchObject({ maxSizeMB: 0.5, useWebWorker: true });
    options.onProgress(25);
    expect(onProgress).toHaveBeenCalledWith(25, "garden.jpg");
  });

  it("gives the library's worker this site's copy of its code, never a CDN's", async () => {
    mocks.compress.mockResolvedValue(photo("garden.jpg", "small"));

    await imageCompressor.compressImage(photo("garden.jpg", "0123456789"));

    const { libURL } = mocks.compress.mock.calls[0][1] as { libURL: string };
    // Absolute, because the library's blob worker cannot resolve a relative address.
    expect(new URL(libURL).pathname).toMatch(
      /browser-image-compression\/dist\/browser-image-compression\.js$/
    );
    expect(libURL).not.toContain("jsdelivr");
  });

  it("keeps the original file when sequential compression fails and continues", async () => {
    const first = photo("first.jpg", "first image");
    const second = photo("second.jpg", "second image");
    const smaller = photo("second.jpg", "small");
    const onProgress = vi.fn();
    mocks.compress
      .mockRejectedValueOnce(new Error("decoder unavailable"))
      .mockResolvedValueOnce(smaller);

    const results = await imageCompressor.compressImages([first, second], undefined, onProgress);

    expect(results[0]).toMatchObject({
      file: first,
      originalSize: first.size,
      compressedSize: first.size,
      compressionRatio: 0,
    });
    expect(results[1].file).toBe(smaller);
    expect(onProgress).toHaveBeenLastCalledWith(100, "Compression complete");
  });

  it("redraws a photo at its own size, type and name, and has nothing when it cannot be decoded", async () => {
    const odd = new File(["odd"], "beds.png", { type: "image/png", lastModified: 7 });
    mocks.compress.mockResolvedValueOnce(new Blob(["redrawn"], { type: "image/png" }));

    const redrawn = await imageCompressor.redraw(odd);

    expect([redrawn?.name, redrawn?.type, redrawn?.lastModified]).toEqual([
      "beds.png",
      "image/png",
      7,
    ]);
    expect(await redrawn?.text()).toBe("redrawn");
    // Full size, on the main thread.
    expect(mocks.compress.mock.calls[0][1]).toMatchObject({
      maxSizeMB: Number.POSITIVE_INFINITY,
      maxWidthOrHeight: undefined,
      alwaysKeepResolution: true,
      useWebWorker: false,
    });

    mocks.compress.mockRejectedValueOnce(new Error("The source image cannot be decoded"));
    await expect(imageCompressor.redraw(odd)).resolves.toBeNull();
  });
});
