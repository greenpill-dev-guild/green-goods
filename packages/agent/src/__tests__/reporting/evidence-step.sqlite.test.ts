import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setControl } from "../../services/reporting/controls";
import { loadDraft } from "../../services/reporting/drafts";
import { enqueueJob } from "../../services/reporting/jobs";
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

  it("takes the photo after a file whose processing had already ended in silence", async () => {
    await untilPhotoQuestion();
    harness.mediaFailures.remaining = 1;
    await send("photo-1", await shadedPhoto(1), "image/jpeg");
    // As a file was left before a job that ran out of attempts settled it.
    harness.core.db
      .query("UPDATE processing_jobs SET state = 'failed' WHERE kind = 'process_media'")
      .run();

    const taken = await send("photo-2", await shadedPhoto(2), "image/jpeg");
    expect(taken[0]).toBe("Photo added to your report.");
    expect(taken[1]).toContain("• Photos: 1");
  });

  it("asks for the photo again after a document it could only keep", async () => {
    await untilPhotoQuestion();
    setControl(harness.core, "documents", true, { actor: "test", reason: "document" });
    const pdf = new TextEncoder().encode("%PDF-1.7 site report");
    const replies = await send("pdf-1", pdf, "application/pdf");
    expect(replies.at(-1)).toContain("Please send 1 photo(s) of the work.");
  });
});

describe("the wait for the photo", () => {
  const WAIT = 10 * 60 * 1000;
  const REMINDER =
    "I'm still waiting for 1 photo(s) of the work. You can send photos in this chat. I'll keep your report for 7 days after your last answer.";

  /** Lets `ms` pass and returns what the chat heard in it. */
  async function after(ms: number): Promise<string[]> {
    const before = harness.transport.sent.length;
    harness.clock.advance(ms);
    await harness.drain();
    return harness.transport.texts().slice(before);
  }

  it("says once what it is waiting for, and says it no more for that report", async () => {
    await untilPhotoQuestion();
    expect(await after(WAIT - 1)).toEqual([]);
    // The wait is a job in the database, so a deploy in the middle of it loses nothing.
    harness.restart();
    expect(await after(1)).toEqual([REMINDER]);
    expect(await after(WAIT)).toEqual([]);

    // Asked again by the person's own words, the question is put again but never followed twice.
    expect((await harness.say(ADA, "I will send it soon")).at(-1)).toContain(
      "Please send 1 photo(s) of the work."
    );
    expect(await after(WAIT)).toEqual([]);
    expect(await after(24 * 60 * 60 * 1000)).toEqual([]);

    const taken = await send("photo-1", await shadedPhoto(1), "image/jpeg");
    expect(taken.at(-1)).toContain("• Photos: 1");
  });

  it("starts the wait over at every message from the chat", async () => {
    await untilPhotoQuestion();
    await after(WAIT - 60_000);
    await harness.say(ADA, "HELP");
    expect(await after(60_000)).toEqual([]);
    expect(await after(WAIT - 60_000 - 1)).toEqual([]);
    expect(await after(1)).toEqual([REMINDER]);
  });

  it("stays silent once the photo is in", async () => {
    await untilPhotoQuestion();
    await send("photo-1", await shadedPhoto(1), "image/jpeg");
    expect(await after(WAIT)).toEqual([]);
  });

  it("stays silent while a photo that arrived is still being processed", async () => {
    await untilPhotoQuestion();
    harness.mediaFailures.remaining = 1;
    await send("photo-1", await shadedPhoto(1), "image/jpeg");
    // The first download failed, and the next is far enough off to outlast the wait.
    harness.core.db
      .query("UPDATE processing_jobs SET run_after = $at WHERE kind = 'process_media'")
      .run({ at: harness.clock.now() + WAIT + 60_000 });
    expect(await after(WAIT)).toEqual([]);
    expect((await after(60_000)).at(-1)).toContain("• Photos: 1");
  });

  it("never tells someone whose photo is held by a pause that it has not arrived", async () => {
    await untilPhotoQuestion();
    setControl(harness.core, "intake", false, { actor: "operator", reason: "pause" });
    await send("photo-1", await shadedPhoto(1), "image/jpeg");
    expect(await after(WAIT)).not.toContain(REMINDER);
    setControl(harness.core, "intake", true, { actor: "operator", reason: "resume" });
    const resumed = await after(WAIT);
    expect(resumed).not.toContain(REMINDER);
    expect(resumed.at(-1)).toContain("• Photos: 1");
  });

  it("waits from when the question reached the chat, not from when it was written", async () => {
    await untilPhotoQuestion(2);
    setControl(harness.core, "outbound_messages", false, { actor: "operator", reason: "pause" });
    await send("photo-1", await shadedPhoto(1), "image/jpeg");
    expect(await after(WAIT)).toEqual([]);
    expect(await after(WAIT - 1)).toEqual([]);
    setControl(harness.core, "outbound_messages", true, { actor: "operator", reason: "resume" });
    const resumed = await after(1);
    expect(resumed).not.toContain(REMINDER);
    expect(resumed.at(-1)).toContain("Please send 1 photo(s) of the work.");
    expect(await after(WAIT - 1)).toEqual([]);
    expect(await after(1)).toEqual([REMINDER]);
  });

  it("writes no reminder during a pause, so none is sent after the report has expired", async () => {
    await untilPhotoQuestion();
    setControl(harness.core, "outbound_messages", false, { actor: "operator", reason: "pause" });
    await after(WAIT);
    enqueueJob(harness.core, { kind: "retention_sweep", subjectId: "sweep", dedupeKey: "sweep" });
    await after(8 * 24 * 60 * 60 * 1000);
    setControl(harness.core, "outbound_messages", true, { actor: "operator", reason: "resume" });
    const resumed = await after(WAIT);
    expect(resumed).toHaveLength(1);
    expect(resumed[0]).toMatch(/expired/);
  });

  /** The reminder is written, but its first delivery fails, so it waits to be sent again. */
  async function untilReminderWaits(): Promise<void> {
    await untilPhotoQuestion();
    harness.transport.script = [{ status: "retryable", errorCode: "network" }];
    expect(await after(WAIT)).toEqual([]);
  }

  it("delivers a reminder whose first send failed while the chat stays quiet", async () => {
    await untilReminderWaits();
    expect(await after(60_000)).toEqual([REMINDER]);
  });

  it("sends one reminder however long its delivery takes", async () => {
    await untilPhotoQuestion();
    harness.transport.script = [
      { status: "retryable", errorCode: "network", retryAfterMs: 3 * WAIT },
    ];
    expect(await after(WAIT)).toEqual([]);
    expect(await after(WAIT)).toEqual([]);
    expect(await after(WAIT)).toEqual([]);
    expect(await after(WAIT)).toEqual([REMINDER]);
    expect(await after(WAIT)).toEqual([]);
  });

  it("never repeats a reminder that may have arrived", async () => {
    await untilPhotoQuestion();
    // A send that times out may still have reached the chat.
    harness.transport.script = [{ status: "uncertain", errorCode: "timeout" }];
    expect(await after(WAIT)).toEqual([]);
    expect(await after(60_000)).toEqual([]);
    expect(await after(WAIT)).toEqual([]);
    expect(await after(24 * 60 * 60 * 1000)).toEqual([]);
  });

  it("writes no second reminder when the chat writes after one that may have arrived", async () => {
    await untilPhotoQuestion();
    harness.transport.script = [{ status: "uncertain", errorCode: "timeout" }];
    expect(await after(WAIT)).toEqual([]);
    await harness.say(ADA, "HELP");
    expect(await after(WAIT)).toEqual([]);
    expect(await after(24 * 60 * 60 * 1000)).toEqual([]);
  });

  it("drops a reminder still waiting to be sent once the photo is in", async () => {
    await untilReminderWaits();
    const before = harness.transport.sent.length;
    await send("photo-1", await shadedPhoto(1), "image/jpeg");
    await after(WAIT);
    const heard = harness.transport.texts().slice(before);
    expect(heard).not.toContain(REMINDER);
    expect(heard.at(-1)).toContain("• Photos: 1");
  });

  it("drops a reminder still waiting to be sent once the report is cancelled", async () => {
    await untilReminderWaits();
    const before = harness.transport.sent.length;
    await harness.say(ADA, "CANCEL");
    await after(WAIT);
    expect(harness.transport.texts().slice(before)).not.toContain(REMINDER);
  });

  it("reminds after the question is asked again when the first reminder was dropped", async () => {
    await untilReminderWaits();
    // The dropped reminder holds back no answer while its retry would still have been waiting.
    expect((await harness.say(ADA, "I will send it soon")).at(-1)).toContain(
      "Please send 1 photo(s) of the work."
    );
    expect(await after(WAIT)).toEqual([REMINDER]);
    expect(await after(WAIT)).toEqual([]);
  });

  it("starts the wait over when a message that asks nothing again drops the reminder", async () => {
    await untilReminderWaits();
    await harness.say(ADA, "HELP");
    expect(await after(WAIT - 1)).toEqual([]);
    expect(await after(1)).toEqual([REMINDER]);
    expect(await after(WAIT)).toEqual([]);
    expect(await after(24 * 60 * 60 * 1000)).toEqual([]);
  });

  it("still delivers a STATUS answer whose first send failed", async () => {
    await untilPhotoQuestion();
    harness.transport.script = [{ status: "retryable", errorCode: "network" }];
    await harness.say(ADA, "STATUS");
    await harness.say(ADA, "HELP");
    expect(await after(60_000)).toContain(
      `Your report for TAS is still being filled in. ${REMINDER}`
    );
  });

  it.each(["STOP", "DELETE", "CANCEL"])("says nothing after %s", async (word) => {
    await untilPhotoQuestion();
    await harness.say(ADA, word);
    expect(await after(WAIT)).toEqual([]);
    expect(await after(24 * 60 * 60 * 1000)).toEqual([]);
  });

  it("answers STATUS with the same words, which then stand in for the reminder", async () => {
    await untilPhotoQuestion();
    const status = await harness.say(ADA, "STATUS");
    expect(status).toEqual([`Your report for TAS is still being filled in. ${REMINDER}`]);
    expect(await after(WAIT)).toEqual([]);
    // Asked again, it still answers.
    expect(await harness.say(ADA, "STATUS")).toEqual(status);
  });

  it("answers STATUS as before while a photo is on its way", async () => {
    await untilPhotoQuestion();
    harness.mediaFailures.remaining = 1;
    await send("photo-1", await shadedPhoto(1), "image/jpeg");
    expect(await harness.say(ADA, "STATUS")).toEqual([
      "Your report for TAS is still being filled in.",
    ]);
  });

  it("counts only the photos still missing", async () => {
    await untilPhotoQuestion(2);
    await send("photo-1", await shadedPhoto(1), "image/jpeg");
    expect(await after(WAIT)).toEqual([REMINDER]);
  });

  it.each([
    ["es", /^Todavía espero 1 foto\(s\) del trabajo\. .* durante 7 días/],
    ["pt", /^Ainda estou esperando 1 foto\(s\) do trabalho\. .* por 7 dias/],
  ])("reminds in the chat's language: %s", async (locale, words) => {
    await untilPhotoQuestion();
    await harness.say(ADA, `LANGUAGE ${locale}`);
    const heard = await after(WAIT);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatch(words);
  });
});
