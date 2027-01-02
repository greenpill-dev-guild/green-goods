import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUBLIC_RATE_LIMIT_POLICIES } from "../../api/public-protection";
import { sha256Hex } from "../../services/reporting/media-store";
import type { TestBrowser } from "./support/browser";
import {
  bolaAccount,
  confirmLinkAndPublish,
  openSigningPage,
  reportUntilSummary,
} from "./support/flows";
import { ADA, BOLA, Harness, type Person } from "./support/harness";
import { shadedPhoto } from "./support/media";

/**
 * The signing page's photos: `GET /messaging/media/:id` serves a draft's sanitized photo to the
 * session that may sign it, within the same per-session read limit as the draft itself.
 */
const { limit: READS, windowMs: WINDOW_MS } = PUBLIC_RATE_LIMIT_POLICIES.messaging_read;
const LIMITED = { status: 429, body: { ok: false, errorCode: "rate_limited" } };

let harness: Harness;
let page: TestBrowser;
let draftId: string;
let photoId: string;
/** The digest the report names for its photo, and so the file the page must show. */
let photoDigest: string;

/** Answers every question, then sends the photo; its summary is the one to confirm. */
async function reportWithPhoto(to: Harness, person: Person = ADA): Promise<string[]> {
  await reportUntilSummary(to, person);
  to.mediaFiles.set("photo-1", await shadedPhoto(1));
  return to.say(person, "", {
    text: undefined,
    media: [{ providerMediaId: "photo-1", declaredMime: "image/jpeg" }],
  });
}

beforeEach(async () => {
  harness = new Harness();
  await confirmLinkAndPublish(harness, ADA, undefined, reportWithPhoto);
  const { browser, view } = await openSigningPage(harness);
  page = browser;
  draftId = view.resourceId;
  photoId = view.evidence[0]?.assetId ?? "";
  photoDigest = view.evidence[0]?.digest ?? "";
});
afterEach(() => {
  harness.close();
});

/**
 * Loads the photo as the page's image tag does: cookies only, no Origin and no CSRF token. A
 * served photo is named by its digest.
 */
async function photo(browser?: TestBrowser) {
  const cookie = [...(browser?.cookies ?? [])].map(([name, value]) => `${name}=${value}`);
  const response = await harness.app.request(`/messaging/media/${photoId}`, {
    headers: { cookie: cookie.join("; ") },
  });
  const isImage = response.headers.get("content-type") === "image/jpeg";
  return {
    status: response.status,
    headers: response.headers,
    body: isImage
      ? { digest: sha256Hex(new Uint8Array(await response.arrayBuffer())) }
      : await response.json(),
  };
}

/** Spends what is left of the page's reads; opening the page took one for its draft. */
async function usePageReads(): Promise<void> {
  for (let read = 1; read < READS; read += 1) expect((await photo(page)).status).toBe(200);
}

describe("signing page photos", () => {
  it("serves the session's sanitized photo and keeps it out of caches", async () => {
    const served = await photo(page);
    expect(served).toMatchObject({ status: 200, body: { digest: photoDigest } });
    expect(served.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses photos past the session's read limit without opening the file, until the window ends", async () => {
    await usePageReads();
    const opened = vi.spyOn(harness.core.keyring, "openBytes");
    const refused = await photo(page);
    expect(refused).toMatchObject(LIMITED);
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(opened).not.toHaveBeenCalled();

    harness.clock.advance(WINDOW_MS);
    expect((await photo(page)).status).toBe(200);
    expect(opened).toHaveBeenCalledOnce();
  });

  it("counts photos and drafts together, for that session only", async () => {
    await usePageReads();
    expect(await page.request("GET", `/messaging/drafts/${draftId}`)).toMatchObject(LIMITED);

    const { browser: reopened } = await openSigningPage(harness);
    expect((await photo(reopened)).status).toBe(200);
  });

  it("asks for a session first, and never serves another person's photo", async () => {
    await confirmLinkAndPublish(harness, BOLA, bolaAccount);
    const { browser: bola } = await openSigningPage(harness, bolaAccount);
    const foreign = { status: 404, body: { ok: false, errorCode: "unavailable" } };
    expect(await photo(bola)).toMatchObject(foreign);

    await usePageReads();
    expect(await photo(page)).toMatchObject(LIMITED);
    expect(await photo()).toMatchObject({
      status: 401,
      body: { ok: false, errorCode: "access_required" },
    });
    expect(await photo(bola)).toMatchObject(foreign);
  });
});
