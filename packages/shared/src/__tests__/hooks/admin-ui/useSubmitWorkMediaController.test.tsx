import { act, renderHook } from "@testing-library/react";
import { createIntl } from "react-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSubmitWorkMediaController } from "../../../hooks/admin-ui/garden/useSubmitWorkMediaController";
import messages from "../../../i18n/en.json";
import { WORK_PHOTO_COMPRESSION } from "../../../modules/work/media-processing";

const compressorMocks = vi.hoisted(() => ({
  shouldCompress: vi.fn(() => false),
  compressImages: vi.fn(),
}));

// Container rewriting is tested separately. Keep its output deterministic here
// while exercising the real attachment intake and the Hub's staging decision.
vi.mock("../../../modules/media/video-metadata", () => ({
  withoutVideoMetadata: async (file: File) => file,
}));
vi.mock("../../../modules/media/image-metadata", () => ({
  withoutPhotoMetadata: async (file: File) => file,
}));
vi.mock("../../../utils/work/image-compression", () => ({
  imageCompressor: compressorMocks,
}));

const intl = createIntl({ locale: "en", messages });
const media = (name: string, type: string) => new File(["evidence"], name, { type });
let duration = 30;

beforeEach(() => {
  duration = 30;
  compressorMocks.shouldCompress.mockReset().mockReturnValue(false);
  compressorMocks.compressImages.mockReset();
  const createElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag, options) => {
    if (tag !== "video") return createElement(tag, options);
    const video = {
      duration,
      onloadedmetadata: null as (() => void) | null,
      onerror: null,
      removeAttribute: vi.fn(),
      set src(_url: string) {
        queueMicrotask(() => video.onloadedmetadata?.());
      },
    };
    return video as unknown as HTMLVideoElement;
  });
});

afterEach(() => vi.restoreAllMocks());

describe("useSubmitWorkMediaController", () => {
  it.each([
    "video/mp4",
    "video/webm",
  ])("keeps a supported 30-second %s clip beside a photo", async (type) => {
    const { result } = renderHook(() => useSubmitWorkMediaController("action", intl.formatMessage));
    await act(() =>
      result.current.handleFilesChange([
        media("before.jpg", "image/jpeg"),
        media("walkthrough", type),
      ])
    );

    expect(result.current.images.map((file) => file.type)).toEqual(["image/jpeg", type]);
    expect(result.current.mediaFeedback).toBeNull();
  });

  it("refuses an overlong clip while keeping the photo from the same pick", async () => {
    duration = 30.001;
    const { result } = renderHook(() => useSubmitWorkMediaController("action", intl.formatMessage));
    await act(() =>
      result.current.handleFilesChange([
        media("before.jpg", "image/jpeg"),
        media("long.mp4", "video/mp4"),
      ])
    );

    expect(result.current.images.map((file) => file.name)).toEqual(["before.jpg"]);
    expect(result.current.mediaFeedback?.message).toContain("30 seconds");
  });

  it("refuses an oversized video before reading its bytes", async () => {
    const file = media("large.mp4", "video/mp4");
    Object.defineProperty(file, "size", { value: 20 * 1024 * 1024 + 1 });
    const read = vi.spyOn(file, "arrayBuffer");
    const { result } = renderHook(() => useSubmitWorkMediaController("action", intl.formatMessage));
    await act(() => result.current.handleFilesChange([file]));

    expect(read).not.toHaveBeenCalled();
    expect(result.current.images).toEqual([]);
    expect(result.current.mediaFeedback?.message).toContain("20 MB");
  });

  it.each([
    "video/quicktime",
    "audio/webm",
    "application/pdf",
  ])("keeps unsupported %s out of the Hub's staged media", async (type) => {
    const file = new File(["%PDF-1.7"], "extra", { type });
    const { result } = renderHook(() => useSubmitWorkMediaController("action", intl.formatMessage));
    await act(() => result.current.handleFilesChange([file]));

    expect(result.current.images).toEqual([]);
    expect(result.current.mediaFeedback).not.toBeNull();
  });

  it("compresses large photos with WORK_PHOTO_COMPRESSION", async () => {
    const photo = media("large.jpg", "image/jpeg");
    const compressed = media("large-compressed.jpg", "image/jpeg");
    compressorMocks.shouldCompress.mockReturnValueOnce(true);
    compressorMocks.compressImages.mockResolvedValueOnce([
      {
        file: compressed,
        originalSize: photo.size,
        compressedSize: compressed.size,
        compressionRatio: 0,
      },
    ]);

    const { result } = renderHook(() => useSubmitWorkMediaController("action", intl.formatMessage));
    await act(() => result.current.handleFilesChange([photo]));

    expect(compressorMocks.shouldCompress).toHaveBeenCalledWith(expect.any(File), 1024);
    expect(compressorMocks.compressImages).toHaveBeenCalledWith(
      [expect.any(File)],
      WORK_PHOTO_COMPRESSION,
      expect.any(Function)
    );
    const [, options] = compressorMocks.compressImages.mock.calls[0];
    expect(options).toBe(WORK_PHOTO_COMPRESSION);
    expect(options).toEqual({
      maxSizeMB: 0.8,
      maxWidthOrHeight: 2048,
      initialQuality: 0.8,
      useWebWorker: true,
    });
    expect(result.current.images).toHaveLength(1);
    expect(result.current.images[0]).toBe(compressed);
  });
});
