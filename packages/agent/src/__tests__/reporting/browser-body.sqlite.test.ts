import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { latestLink, reportUntilSummary } from "./support/flows";
import { ADA, Harness, summaryToken } from "./support/harness";

const LIMIT_BYTES = 16 * 1024;
const CHUNK_BYTES = 1024;
/** The chunk that takes a body past the limit; nothing after it may be read. */
const CHUNKS_TO_PASS_LIMIT = LIMIT_BYTES / CHUNK_BYTES + 1;

let harness: Harness;
let requestId: string;
beforeEach(async () => {
  harness = new Harness();
  const summary = await reportUntilSummary(harness);
  await harness.say(ADA, `CONFIRM ${summaryToken(summary)}`);
  requestId = new URL(latestLink(harness)).pathname.split("/").at(-1) ?? "";
});
afterEach(() => {
  harness.close();
});

/** A valid request for this browser link, filled with trailing spaces to an exact size in bytes. */
function bodyOf(bytes: number, note = ""): Uint8Array {
  const body = new Uint8Array(bytes).fill(0x20);
  body.set(new TextEncoder().encode(JSON.stringify({ requestId, note })));
  return body;
}

/** Opens the link with a body sent in chunks, and counts the chunks the route asked for. */
async function open(bytes: Uint8Array, headers: Record<string, string> = {}) {
  let chunksRead = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const start = chunksRead * CHUNK_BYTES;
        chunksRead += 1;
        controller.enqueue(bytes.subarray(start, start + CHUNK_BYTES));
        if (start + CHUNK_BYTES >= bytes.byteLength) controller.close();
      },
    },
    { highWaterMark: 0 }
  );
  const response = await harness.app.request("/messaging/challenges", {
    method: "POST",
    headers: {
      origin: harness.core.settings.browserOrigin,
      "x-gg-bootstrap": "1",
      ...headers,
    },
    body,
    duplex: "half",
  } as RequestInit);
  return { status: response.status, body: await response.json(), chunksRead };
}

const challenges = () =>
  harness.core.db.query("SELECT count(*) AS n FROM browser_challenges").get() as { n: number };

const REFUSED = { status: 400, body: { ok: false, errorCode: "invalid_request" } };

describe("browser request body limit", () => {
  it("takes a body of exactly 16 KB sent in chunks", async () => {
    expect(await open(bodyOf(LIMIT_BYTES))).toMatchObject({ status: 201, body: { ok: true } });
    expect(challenges()).toEqual({ n: 1 });
  });

  it("refuses one byte more, and counts bytes rather than characters", async () => {
    expect(await open(bodyOf(LIMIT_BYTES + 1))).toMatchObject(REFUSED);
    const wide = bodyOf(LIMIT_BYTES + 1, "é".repeat(LIMIT_BYTES / 4));
    expect(new TextDecoder().decode(wide).length).toBeLessThan(LIMIT_BYTES);
    expect(await open(wide)).toMatchObject(REFUSED);
    expect(challenges()).toEqual({ n: 0 });
  });

  it.each([
    ["no declared length", {}],
    ["a length declared too small", { "content-length": "64" }],
    ["a declared length that is not a number", { "content-length": "unknown" }],
  ])("stops reading an oversized body at the limit with %s", async (_case, headers) => {
    const result = await open(bodyOf(LIMIT_BYTES * 8), headers);
    expect(result).toMatchObject(REFUSED);
    expect(result.chunksRead).toBe(CHUNKS_TO_PASS_LIMIT);
    expect(challenges()).toEqual({ n: 0 });
  });

  it("reads nothing of a body declared over the limit", async () => {
    const result = await open(bodyOf(LIMIT_BYTES * 8), {
      "content-length": String(LIMIT_BYTES * 8),
    });
    expect(result).toMatchObject(REFUSED);
    expect(result.chunksRead).toBe(0);
  });
});
