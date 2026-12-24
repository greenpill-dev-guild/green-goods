import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setControl } from "../../services/reporting/controls";
import { loadDraft } from "../../services/reporting/drafts";
import type { PrivateMediaStore } from "../../services/reporting/media-store";
import { processMedia } from "../../services/reporting/media/process";
import { drain, type ReportingWorkerDeps } from "../../services/reporting/worker";
import { planting, snapshot, TAS } from "./support/fixtures";
import { reportUntilSummary } from "./support/flows";
import { ADA, Harness } from "./support/harness";
import { FixtureMediaFetcher, shadedPhoto, VIDEO_CLIP } from "./support/media";

/**
 * A report whose last question is the photo of the work. Whatever is sent there is answered: a
 * photo moves the report on to its summary, and a file that cannot be used is named with what to
 * do next. Telegram's own forms of a photo are covered in telegram-channel.sqlite.test.ts.
 */
let harness: Harness;

beforeEach(() => {
  harness = new Harness();
});

afterEach(() => {
  harness.close();
});

/** Answers everything but the photo, for an activity that requires `minimum` of them. */
async function untilPhotoQuestion(minimum = 1): Promise<string[]> {
  harness.catalog.actions.set(TAS.key, [
    snapshot(planting({ media: { required: true, minImageCount: minimum, maxImageCount: 3 } })),
  ]);
  return reportUntilSummary(harness);
}

async function send(id: string, bytes: Uint8Array, mime: string, declaredSize?: number) {
  harness.mediaFiles.set(id, bytes);
  return harness.say(ADA, "", {
    text: undefined,
    media: [{ providerMediaId: id, declaredMime: mime, ...(declaredSize ? { declaredSize } : {}) }],
  });
}

function draft() {
  const row = harness.core.db.query("SELECT id FROM work_drafts").get() as { id: string };
  return loadDraft(harness.core, row.id);
}

/** The worker with a private store that loses the sanitized photo while `broken` says so. */
function withStore(broken: () => boolean): ReportingWorkerDeps {
  const store = harness.media();
  const media: PrivateMediaStore = {
    ...store,
    put: async (bytes, name) => {
      if (broken() && name.startsWith("sanitized:")) throw new Error("no space left on device");
      return store.put(bytes, name);
    },
  };
  return harness.deps({
    process_media: (job) =>
      processMedia(
        {
          core: harness.core,
          media,
          fetcher: new FixtureMediaFetcher(harness.mediaFiles),
          tools: harness.documents,
          audio: harness.audio,
          catalog: harness.catalog,
          openai: null,
        },
        job
      ),
  });
}

describe("a file sent for the photo question", () => {
  it.each([
    ["a video", VIDEO_CLIP, "video/mp4", undefined, /can't use that kind of file.*send photos/],
    [
      "a photo over 10 MB",
      new Uint8Array(1),
      "image/jpeg",
      11 * 1024 * 1024,
      /larger than 10 MB.*send a smaller file/,
    ],
    [
      "a damaged photo",
      new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
      "image/jpeg",
      undefined,
      /couldn't read that file.*send it again/,
    ],
  ])("names %s and what to send instead, then still takes the photo", async (_name, bytes, mime, size, reason) => {
    expect((await untilPhotoQuestion()).at(-1)).toContain("Please send 1 photo(s) of the work.");
    const refused = await send("unusable", bytes, mime, size);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatch(reason);

    const taken = await send("photo-1", await shadedPhoto(1), "image/jpeg");
    expect(taken[0]).toBe("Photo added to your report.");
    expect(taken[1]).toContain("• Photos: 1");
  });

  it("asks for the photo again once it has given up downloading it", async () => {
    await untilPhotoQuestion();
    harness.mediaFailures.remaining = 5;
    const before = harness.transport.sent.length;
    await send("photo-1", await shadedPhoto(1), "image/jpeg");
    for (let retry = 0; retry < 4; retry += 1) {
      harness.clock.advance(20_000);
      await harness.drain();
    }
    expect(harness.transport.texts().slice(before)).toEqual([
      "I couldn't download your file. Please send it again.",
    ]);
  });

  it("says a repeated photo is already in the report before asking for another", async () => {
    expect((await untilPhotoQuestion(2)).at(-1)).toContain("Please send 2 photo(s) of the work.");
    await send("photo-1", await shadedPhoto(1), "image/jpeg");
    const repeated = await send("photo-1-again", await shadedPhoto(1), "image/jpeg");
    expect(repeated).toHaveLength(2);
    expect(repeated[0]).toBe("That photo is already in your report.");
    expect(repeated[1]).toContain("Please send 1 photo(s) of the work.");
  });

  it("says so when adding a photo keeps failing, and takes the photo sent after it", async () => {
    await untilPhotoQuestion();
    let broken = true;
    const deps = withStore(() => broken);
    const before = harness.transport.sent.length;
    harness.mediaFiles.set("photo-1", await shadedPhoto(1));
    const photo = (id: string) =>
      harness.message(ADA, {
        text: undefined,
        media: [{ providerMediaId: id, declaredMime: "image/jpeg" }],
      });
    await harness.post(photo("photo-1"));
    await drain(deps);
    for (let retry = 0; retry < 5; retry += 1) {
      harness.clock.advance(30_000);
      await drain(deps);
    }
    expect(harness.transport.texts().slice(before)).toEqual([
      "Something went wrong while I was adding your file. Your report is saved; please send the file again.",
    ]);
    expect(draft()?.content.evidence).toHaveLength(0);

    broken = false;
    harness.mediaFiles.set("photo-2", await shadedPhoto(2));
    await harness.post(photo("photo-2"));
    await drain(deps);
    const after = harness.transport.texts().slice(before + 1);
    expect(after[0]).toBe("Photo added to your report.");
    expect(after[1]).toContain("• Photos: 1");
  });

  it("asks for the photo again after a document it could only keep", async () => {
    await untilPhotoQuestion();
    setControl(harness.core, "documents", true, { actor: "test", reason: "document" });
    const pdf = new TextEncoder().encode("%PDF-1.7 site report");
    const replies = await send("pdf-1", pdf, "application/pdf");
    expect(replies.at(-1)).toContain("Please send 1 photo(s) of the work.");
  });
});
