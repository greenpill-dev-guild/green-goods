/**
 * WorkMedia Component Tests
 *
 * Tests for the media upload component used in work submission.
 */

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { IntlProvider } from "react-intl";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Mock window.matchMedia before anything else
beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

// Mock shared barrel imports — component imports everything from @green-goods/shared
vi.mock("@green-goods/shared/config/default-chain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

vi.mock("@green-goods/shared/modules/work/media-processing", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/modules/work/media-processing")>()),
  // Mirrors the real rule: a HEIC photo is refused unless the caller keeps it waiting.
  validateWorkAttachments: (
    media: File[],
    _audio?: File[],
    _minPhotos?: number,
    policy?: { pendingHeic?: "accept" | "reject" }
  ) =>
    media.some(heicToMocks.isHeicName) && policy?.pendingHeic !== "accept" ? ["media-type"] : [],
  isHeicFile: (file: File) => heicToMocks.isHeicName(file),
  validateWorkVideo: async () => true,
  getWorkMediaId: (file: File) => `media-${file.name}-${file.size}-${file.lastModified}`,
  isVideoFile: (file: File) => file.type.startsWith("video/"),
  // Mirrors the real rule: a PDF, Markdown, text or Word file, by type or extension.
  isWorkDocument: (file: File) =>
    file.type === "application/pdf" || /\.(pdf|md|markdown|txt|docx?)$/i.test(file.name),
  WORK_DOCUMENT_ACCEPT: "application/pdf,.pdf,text/markdown,.md",
  WORK_DOCUMENT_MAX_COUNT: 5,
  getSafeMediaBatchMetadata: (files: File[]) => ({
    file_count: files.length,
    mime_types: files.map((file) => file.type || "unknown"),
    extensions: files.map((file) => file.name.split(".").pop() ?? "unknown"),
    size_buckets: ["0-1mb"],
    image_count: files.filter((file) => file.type.startsWith("image/")).length,
    video_count: files.filter((file) => file.type.startsWith("video/")).length,
  }),
  getSafeMediaMetadata: (file: File) => ({
    extension: file.name.split(".").pop() ?? "unknown",
    mime_type: file.type || "unknown",
    size_bucket: "0-1mb",
    media_kind: file.type.startsWith("video/") ? "video" : "image",
  }),
}));

vi.mock("@green-goods/shared/modules/work/submission-flow", () => ({
  prepareWorkSubmission: vi.fn(
    async (files: File[], options?: { onHeicConversionDeferred?: (file: File) => void }) => {
      const accepted = [];
      const converted = [];

      for (const file of files) {
        if (heicToMocks.isHeicName(file) && !heicToMocks.decoderAvailable) {
          options?.onHeicConversionDeferred?.(file);
          accepted.push({
            file,
            originalFile: file,
            converted: false,
            pendingConversion: true,
            metadata: {
              extension: "heic",
              mime_type: file.type || "unknown",
              size_bucket: "0-1mb",
              media_kind: "image",
            },
          });
          continue;
        }
        if (
          (file.type === "image/heic" || file.name.endsWith(".heic")) &&
          (await heicToMocks.isHeic(file))
        ) {
          const blob = await heicToMocks.heicTo({
            blob: file,
            type: "image/jpeg",
            quality: 0.85,
          });
          const convertedFile = new File([blob], file.name.replace(/\.[^.]+$/, ".jpg"), {
            type: "image/jpeg",
            lastModified: file.lastModified,
          });
          const entry = {
            file: convertedFile,
            originalFile: file,
            converted: true,
            metadata: {
              extension: "jpg",
              mime_type: "image/jpeg",
              size_bucket: "0-1mb",
              media_kind: "image",
            },
          };
          accepted.push(entry);
          converted.push({ originalFile: file, file: convertedFile, metadata: entry.metadata });
          continue;
        }

        accepted.push({
          file,
          originalFile: file,
          converted: false,
          metadata: {
            extension: file.name.split(".").pop() ?? "unknown",
            mime_type: file.type || "unknown",
            size_bucket: "0-1mb",
            media_kind: file.type.startsWith("video/") ? "video" : "image",
          },
        });
      }

      return { accepted, rejected: [], converted };
    }
  ),
}));

vi.mock("@green-goods/shared/components/Audio/AudioPlayer", () => ({
  AudioPlayer: ({ file }: any) => <div data-testid="audio-player">{file?.name}</div>,
}));

vi.mock("@green-goods/shared/modules/app/posthog", () => ({
  track: vi.fn(),
}));

vi.mock("@green-goods/shared/components/Toast/toast.service", () => ({
  toastService: {
    info: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@green-goods/shared/modules/job-queue/media-resource-manager", () => ({
  mediaResourceManager: {
    getOrCreateUrl: vi.fn((file: File) => `blob:mock-url-${file.name}`),
    cleanupUrls: vi.fn(),
  },
}));

vi.mock("@green-goods/shared/utils/work/image-compression", () => ({
  imageCompressor: {
    shouldCompress: vi.fn(() => false),
    compressImages: vi.fn().mockImplementation((files: File[]) => Promise.resolve(files)),
    getCompressionStats: vi.fn().mockReturnValue({}),
  },
}));

const heicToMocks = vi.hoisted(() => ({
  heicTo: vi.fn(),
  isHeic: vi.fn(),
  decoderAvailable: true,
  isHeicName: (file: File) => /\.hei[cf]$/i.test(file.name) || /^image\/hei[cf]/.test(file.type),
}));

vi.mock("heic-to/csp", () => heicToMocks);

// Mock the components that WorkMedia uses
vi.mock("@/components/Cards", () => ({
  FormInfo: ({ title, description }: any) => (
    <div data-testid="form-info">
      <h3>{title}</h3>
      <p>{description}</p>
    </div>
  ),
}));

vi.mock("@/components/Communication", () => ({
  Badge: ({ children }: any) => <span data-testid="badge">{children}</span>,
}));

vi.mock("@/components/Display", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/Display")>()),
  ImagePreviewDialog: ({ isOpen }: any) =>
    isOpen ? <div data-testid="image-preview-dialog">Preview</div> : null,
}));

vi.mock("@/components/Features", () => ({
  Books: () => <div data-testid="books-icon" />,
}));

// Import after mocks
import { imageCompressor } from "@green-goods/shared/utils/work/image-compression";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import { track } from "@green-goods/shared/modules/app/posthog";
import {
  getWorkMediaId,
  WORK_PHOTO_COMPRESSION,
} from "@green-goods/shared/modules/work/media-processing";
import { prepareWorkSubmission } from "@green-goods/shared/modules/work/submission-flow";
import { WorkMedia } from "../../views/Garden/Media";
import enMessages from "@green-goods/shared/i18n/en.json";

const messages = {
  ...enMessages,
  "app.garden.upload.title": "Upload Media",
  "app.garden.submit.tab.media.instruction": "Please take a clear photo",
  "app.garden.upload.progress": "{current} of {required} photos uploaded",
  "app.garden.upload.mediaRule.needed":
    "{current} of {required, plural, one {# media item} other {# media items}}",
  "app.garden.upload.maxAllowed": "max {max}",
  "app.garden.upload.cta": "Add Photos",
  "app.garden.upload.remove": "Remove",
};

const mockSetAudioNotes = vi.fn();

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <IntlProvider messages={messages} locale="en" defaultLocale="en">
      {ui}
    </IntlProvider>
  );
}

function fileListFrom(files: File[]): FileList {
  return {
    length: files.length,
    item: (index: number) => files[index] ?? null,
    [Symbol.iterator]: function* () {
      yield* files;
    },
    ...Object.fromEntries(files.map((file, index) => [index, file])),
  } as unknown as FileList;
}

function StatefulWorkMedia({
  initialImages = [],
  heicStateOf,
}: {
  initialImages?: File[];
  heicStateOf?: (file: File) => "waiting" | "converting" | "failed" | undefined;
}) {
  const [images, setImages] = React.useState<File[]>(initialImages);
  const [brokenMediaIds, setBrokenMediaIds] = React.useState<Set<string>>(() => new Set());

  return (
    <WorkMedia
      config={{ title: "Evidence", required: false, maxImageCount: 5 }}
      images={images}
      setImages={setImages}
      audioNotes={[]}
      setAudioNotes={mockSetAudioNotes}
      minRequired={0}
      brokenMediaIds={brokenMediaIds}
      onPreviewFailed={(file) => {
        setBrokenMediaIds((prev) => new Set(prev).add(getWorkMediaId(file)));
      }}
      onRemoveMedia={(file) => {
        const mediaId = getWorkMediaId(file);
        setImages((prev) => prev.filter((item) => getWorkMediaId(item) !== mediaId));
        setBrokenMediaIds((prev) => {
          const next = new Set(prev);
          next.delete(mediaId);
          return next;
        });
      }}
      onRemoveBrokenMedia={() => {
        setImages((prev) => prev.filter((file) => !brokenMediaIds.has(getWorkMediaId(file))));
        setBrokenMediaIds(new Set());
      }}
      ensureWorkSubmissionJourneyId={() => "journey-123"}
      authMode="wallet"
      actionUID={1}
      heicStateOf={heicStateOf}
    />
  );
}

describe("WorkMedia", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    heicToMocks.isHeic.mockResolvedValue(false);
    heicToMocks.heicTo.mockResolvedValue(new Blob(["jpeg"], { type: "image/jpeg" }));
    heicToMocks.decoderAvailable = true;
  });

  it("renders with upload title from config", () => {
    const setImages = vi.fn();

    renderWithIntl(
      <WorkMedia
        config={{
          required: false,
          maxImageCount: 5,
          title: "Upload Photos",
          description: "Take some photos",
        }}
        images={[]}
        setImages={setImages}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
        minRequired={1}
      />
    );

    const formInfos = screen.getAllByTestId("form-info");
    expect(formInfos.length).toBeGreaterThanOrEqual(1);
  });

  it("renders file input for gallery upload", () => {
    const setImages = vi.fn();

    renderWithIntl(
      <WorkMedia
        config={{ title: "Evidence", required: false, maxImageCount: 5 }}
        images={[]}
        setImages={setImages}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
        minRequired={1}
      />
    );

    const galleryInput = document.getElementById("work-media-upload") as HTMLInputElement;
    expect(galleryInput).toBeTruthy();
    expect(galleryInput.type).toBe("file");
    expect(galleryInput.accept).toContain("image/");
    expect(galleryInput.accept).toContain("video/mp4");
    expect(galleryInput.accept).toContain("video/webm");
    // Documents have a picker of their own, so the photo picker keeps the phone's photo grid.
    expect(galleryInput.accept).not.toContain("pdf");
    const documentInput = document.getElementById("work-document-upload") as HTMLInputElement;
    expect(documentInput.accept).toBe("application/pdf,.pdf,text/markdown,.md");
    expect(documentInput.multiple).toBe(true);
  });

  it("renders camera input for capture", () => {
    const setImages = vi.fn();

    renderWithIntl(
      <WorkMedia
        config={{ title: "Evidence", required: false, maxImageCount: 5 }}
        images={[]}
        setImages={setImages}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
        minRequired={1}
      />
    );

    const cameraInput = document.getElementById("work-media-camera") as HTMLInputElement;
    expect(cameraInput).toBeTruthy();
    expect(cameraInput.type).toBe("file");
    expect(cameraInput.getAttribute("capture")).toBe("environment");
  });

  it("displays existing images", () => {
    const setImages = vi.fn();
    const mockFile1 = new File(["content1"], "photo1.jpg", { type: "image/jpeg" });
    const mockFile2 = new File(["content2"], "photo2.jpg", { type: "image/jpeg" });

    renderWithIntl(
      <WorkMedia
        config={{ title: "Evidence", required: true, maxImageCount: 5 }}
        images={[mockFile1, mockFile2]}
        setImages={setImages}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
        minRequired={1}
      />
    );

    // Should render image thumbnails
    const images = screen.getAllByRole("img");
    expect(images.length).toBeGreaterThanOrEqual(2);
  });

  it("shows upload progress when minRequired is set", () => {
    const setImages = vi.fn();

    renderWithIntl(
      <WorkMedia
        config={{ title: "Evidence", required: true, maxImageCount: 5, minImageCount: 2 }}
        images={[]}
        setImages={setImages}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
        minRequired={2}
      />
    );

    // The rule pill says how far the photos are from what the action asks.
    expect(screen.getByText("0 of 2 media items")).toHaveAttribute("role", "status");
  });

  it("counts supported photos and videos together without counting documents or audio", () => {
    const file = (name: string, type: string) => new File(["evidence"], name, { type });
    renderWithIntl(
      <WorkMedia
        images={[
          file("before.jpg", "image/jpeg"),
          file("after.mp4", "video/mp4"),
          file("notes.pdf", "application/pdf"),
        ]}
        setImages={vi.fn()}
        audioNotes={[file("note.webm", "audio/webm")]}
        setAudioNotes={mockSetAudioNotes}
        minRequired={3}
      />
    );
    expect(screen.getByText("2 of 3 media items")).toHaveAttribute("role", "status");
  });

  it("exposes the photo and document pickers via refs, each opening its own input", () => {
    const setImages = vi.fn();
    const galleryClickRef = { current: null as (() => void) | null };
    const documentClickRef = { current: null as (() => void) | null };

    renderWithIntl(
      <WorkMedia
        config={{ title: "Evidence", required: false, maxImageCount: 5 }}
        images={[]}
        setImages={setImages}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
        minRequired={1}
        onMediaClickRef={galleryClickRef}
        onDocumentClickRef={documentClickRef}
      />
    );

    const gallery = document.getElementById("work-media-upload") as HTMLInputElement;
    const documents = document.getElementById("work-document-upload") as HTMLInputElement;
    const galleryClick = vi.spyOn(gallery, "click");
    const documentsClick = vi.spyOn(documents, "click");
    documentClickRef.current?.();
    expect(documentsClick).toHaveBeenCalledTimes(1);
    expect(galleryClick).not.toHaveBeenCalled();
    galleryClickRef.current?.();
    expect(galleryClick).toHaveBeenCalledTimes(1);
  });

  it("exposes camera click handler via ref", () => {
    const setImages = vi.fn();
    const cameraClickRef = { current: null as (() => void) | null };

    renderWithIntl(
      <WorkMedia
        config={{ title: "Evidence", required: false, maxImageCount: 5 }}
        images={[]}
        setImages={setImages}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
        minRequired={1}
        onCameraClickRef={cameraClickRef}
      />
    );

    // The ref should be populated with a function
    expect(cameraClickRef.current).toBeInstanceOf(Function);
  });

  it("calls setImages when files are added", async () => {
    const setImages = vi.fn();
    const mockFile = new File(["content"], "test.jpg", { type: "image/jpeg" });

    renderWithIntl(
      <WorkMedia
        config={{ title: "Evidence", required: false, maxImageCount: 5 }}
        images={[]}
        setImages={setImages}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
        minRequired={1}
      />
    );

    const galleryInput = document.getElementById("work-media-upload") as HTMLInputElement;

    // Simulate file selection
    fireEvent.change(galleryInput, { target: { files: fileListFrom([mockFile]) } });

    // setImages should be called (may be async due to compression)
    await waitFor(() => {
      expect(setImages).toHaveBeenCalled();
    });
  });

  it("keeps a document from a pick that brings more photos than the action takes", async () => {
    const setImages = vi.fn();
    const held = new File(["one"], "panels.jpg", { type: "image/jpeg" });
    const extra = new File(["two"], "roof.jpg", { type: "image/jpeg" });
    const certificate = new File(["%PDF-1.7"], "certificate.pdf", { type: "application/pdf" });

    renderWithIntl(
      <WorkMedia
        config={{ title: "Evidence", required: false, maxImageCount: 1 }}
        images={[held]}
        setImages={setImages}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
      />
    );

    const galleryInput = document.getElementById("work-media-upload") as HTMLInputElement;
    fireEvent.change(galleryInput, { target: { files: fileListFrom([extra, certificate]) } });

    // Documents have their own allowance, so only the extra photo is left out.
    await waitFor(() => expect(setImages).toHaveBeenCalledTimes(1));
    const update = setImages.mock.calls[0][0] as (previous: File[]) => File[];
    expect(update([held])).toEqual([held, certificate]);
    expect(toastService.error).not.toHaveBeenCalled();
  });

  it("keeps a photo from a pick that brings more documents than a work carries", async () => {
    const setImages = vi.fn();
    const pdf = (name: string) => new File(["%PDF-1.7"], name, { type: "application/pdf" });
    const held = ["a", "b", "c", "d", "e"].map((name) => pdf(`${name}.pdf`));
    const photo = new File(["photo"], "panels.jpg", { type: "image/jpeg" });

    renderWithIntl(
      <WorkMedia
        config={{ title: "Evidence", required: false, maxImageCount: 5 }}
        images={held}
        setImages={setImages}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
      />
    );

    const galleryInput = document.getElementById("work-media-upload") as HTMLInputElement;
    fireEvent.change(galleryInput, { target: { files: fileListFrom([photo, pdf("f.pdf")]) } });

    // Photos have their own allowance, so only the sixth document is left out.
    await waitFor(() => expect(setImages).toHaveBeenCalledTimes(1));
    const update = setImages.mock.calls[0][0] as (previous: File[]) => File[];
    expect(update(held)).toEqual([...held, photo]);
    expect(toastService.info).toHaveBeenCalledWith(
      expect.objectContaining({ message: "A work can carry up to 5 documents." })
    );
    // The upload counts what was added; the dropped document counts only as dropped.
    expect(track).toHaveBeenCalledWith(
      "media_upload_complete",
      expect.objectContaining({ count: 1, imageCount: 1, documentCount: 0, droppedCount: 1 }),
      expect.anything()
    );
  });

  it("explains each limit a pick runs past", async () => {
    const pdf = (name: string) => new File(["%PDF-1.7"], name, { type: "application/pdf" });
    const photo = (name: string) => new File(["photo"], name, { type: "image/jpeg" });
    const held = ["a", "b", "c", "d", "e"].flatMap((name) => [
      pdf(`${name}.pdf`),
      photo(`${name}.jpg`),
    ]);

    renderWithIntl(
      <WorkMedia
        config={{ title: "Evidence", required: false, maxImageCount: 5 }}
        images={held}
        setImages={vi.fn()}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
      />
    );

    const galleryInput = document.getElementById("work-media-upload") as HTMLInputElement;
    fireEvent.change(galleryInput, {
      target: { files: fileListFrom([photo("f.jpg"), pdf("f.pdf")]) },
    });

    await waitFor(() => expect(toastService.info).toHaveBeenCalledTimes(1));
    const [{ message }] = vi.mocked(toastService.info).mock.calls[0];
    expect(message).toMatch(/up to 5 for this action/);
    expect(message).toMatch(/up to 5 documents/);
    // Nothing was added, so no upload is counted.
    expect(track).not.toHaveBeenCalledWith(
      "media_upload_complete",
      expect.anything(),
      expect.anything()
    );
  });

  it("counts documents against what is attached once the pick is processed", async () => {
    const setImages = vi.fn();
    const pdf = (name: string) => new File(["%PDF-1.7"], name, { type: "application/pdf" });
    const held = ["a", "b", "c", "d", "e"].map((name) => pdf(`${name}.pdf`));
    const replacement = pdf("f.pdf");
    let finish = () => {};
    vi.mocked(prepareWorkSubmission).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({
              accepted: [
                {
                  file: replacement,
                  originalFile: replacement,
                  converted: false,
                  metadata: {
                    extension: "pdf",
                    mime_type: "application/pdf",
                    size_bucket: "0-1mb",
                    media_kind: "document",
                  },
                },
              ],
              rejected: [],
              converted: [],
            });
        })
    );
    const media = (images: File[]) => (
      <IntlProvider messages={messages} locale="en" defaultLocale="en">
        <WorkMedia
          config={{ title: "Evidence", required: false }}
          images={images}
          setImages={setImages}
          audioNotes={[]}
          setAudioNotes={mockSetAudioNotes}
        />
      </IntlProvider>
    );
    const { rerender } = render(media(held));

    const galleryInput = document.getElementById("work-media-upload") as HTMLInputElement;
    fireEvent.change(galleryInput, { target: { files: fileListFrom([replacement]) } });
    // The gardener removes a document while the new one is still being processed.
    rerender(media(held.slice(1)));
    await act(async () => finish());

    await waitFor(() => expect(setImages).toHaveBeenCalledTimes(1));
    const update = setImages.mock.calls[0][0] as (previous: File[]) => File[];
    expect(update(held.slice(1))).toEqual([...held.slice(1), replacement]);
    expect(toastService.info).not.toHaveBeenCalled();
  });

  it("shows converted HEIC media as a JPEG preview", async () => {
    heicToMocks.isHeic.mockResolvedValue(true);
    const heic = new File(["heic"], "garden.heic", { type: "image/heic" });

    renderWithIntl(<StatefulWorkMedia />);

    const galleryInput = document.getElementById("work-media-upload") as HTMLInputElement;
    fireEvent.change(galleryInput, { target: { files: fileListFrom([heic]) } });

    await waitFor(() => {
      expect(screen.getByRole("img", { name: /uploaded 1/i })).toBeInTheDocument();
    });
    await waitFor(() =>
      expect(screen.getByRole("img", { name: /uploaded 1/i })).toHaveAttribute(
        "src",
        "blob:mock-url-garden.jpg"
      )
    );
  });

  it("keeps a HEIC photo the decoder cannot convert yet, with the rest of the pick", async () => {
    heicToMocks.decoderAvailable = false;
    const heic = new File(["heic"], "garden.heic", { type: "image/heic" });
    const jpeg = new File(["jpeg"], "photo.jpg", { type: "image/jpeg" });

    renderWithIntl(
      <StatefulWorkMedia
        heicStateOf={(file) => (heicToMocks.isHeicName(file) ? "waiting" : undefined)}
      />
    );
    const galleryInput = document.getElementById("work-media-upload") as HTMLInputElement;
    fireEvent.change(galleryInput, { target: { files: fileListFrom([heic, jpeg]) } });

    expect(await screen.findByTestId("pending-photo")).toHaveAttribute("data-state", "waiting");
    expect(screen.getByRole("img", { name: /uploaded 2/i })).toBeInTheDocument();
    expect(toastService.info).toHaveBeenCalledTimes(1);
    expect(toastService.error).not.toHaveBeenCalled();
    // Identity, not equality: two File objects compare equal field by field.
    const compressed = vi.mocked(imageCompressor.shouldCompress).mock.calls.map(([file]) => file);
    expect(compressed.some((file) => file === heic)).toBe(false);
  });

  it("removes broken previews without removing good media", async () => {
    const good = new File(["good"], "good.jpg", { type: "image/jpeg" });
    const broken = new File(["broken"], "broken.jpg", { type: "image/jpeg" });

    renderWithIntl(<StatefulWorkMedia initialImages={[good, broken]} />);

    const images = screen.getAllByRole("img");
    await waitFor(() => expect(images[1]).toHaveAttribute("src", "blob:mock-url-broken.jpg"));
    fireEvent.error(images[1]);

    expect(await screen.findByText("Some media previews failed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove Broken Media" }));

    await waitFor(() => {
      expect(screen.getAllByRole("img")).toHaveLength(1);
    });
    expect(screen.getByRole("img")).toHaveAttribute("src", "blob:mock-url-good.jpg");
  });

  it("removes media by file identity rather than index", () => {
    const first = new File(["first"], "first.jpg", { type: "image/jpeg" });
    const second = new File(["second"], "second.jpg", { type: "image/jpeg" });
    const onRemoveMedia = vi.fn();

    renderWithIntl(
      <WorkMedia
        config={{ title: "Evidence", required: false, maxImageCount: 5 }}
        images={[first, second]}
        setImages={vi.fn()}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
        onRemoveMedia={onRemoveMedia}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove media 2" }));

    expect(onRemoveMedia).toHaveBeenCalledWith(second, "media");
  });
  it("retains the independent original when compression fails", async () => {
    vi.mocked(imageCompressor.shouldCompress).mockReturnValueOnce(true);
    vi.mocked(imageCompressor.compressImages).mockRejectedValueOnce(
      new Error("compression failed")
    );
    const setImages = vi.fn();
    renderWithIntl(
      <WorkMedia
        images={[]}
        setImages={setImages}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
        minRequired={1}
      />
    );
    const file = new File(["photo"], "saved.jpg", { type: "image/jpeg" });
    fireEvent.change(document.getElementById("work-media-upload")!, {
      target: { files: fileListFrom([file]) },
    });
    await waitFor(() => expect(setImages).toHaveBeenCalled());
    expect(setImages.mock.calls[0][0]([])[0].name).toBe("saved.jpg");
  });

  it("compresses large photos with WORK_PHOTO_COMPRESSION", async () => {
    const original = new File(["photo"], "large.jpg", { type: "image/jpeg" });
    const compressed = new File(["small"], "large.jpg", { type: "image/jpeg" });
    vi.mocked(imageCompressor.shouldCompress).mockReturnValueOnce(true);
    vi.mocked(imageCompressor.compressImages).mockResolvedValueOnce([
      {
        file: compressed,
        originalSize: original.size,
        compressedSize: compressed.size,
        compressionRatio: 0,
      },
    ]);
    const setImages = vi.fn();
    renderWithIntl(
      <WorkMedia
        images={[]}
        setImages={setImages}
        audioNotes={[]}
        setAudioNotes={mockSetAudioNotes}
        minRequired={1}
      />
    );
    fireEvent.change(document.getElementById("work-media-upload")!, {
      target: { files: fileListFrom([original]) },
    });
    await waitFor(() => expect(setImages).toHaveBeenCalled());
    expect(imageCompressor.shouldCompress).toHaveBeenCalledWith(original, 1024);
    expect(imageCompressor.compressImages).toHaveBeenCalledWith(
      [original],
      WORK_PHOTO_COMPRESSION,
      expect.any(Function)
    );
    const [, options] = vi.mocked(imageCompressor.compressImages).mock.calls[0];
    expect(options).toBe(WORK_PHOTO_COMPRESSION);
    expect(options).toEqual({
      maxSizeMB: 0.8,
      maxWidthOrHeight: 2048,
      initialQuality: 0.8,
      useWebWorker: true,
    });
    expect(setImages.mock.calls[0][0]([])[0]).toBe(compressed);
  });
});
